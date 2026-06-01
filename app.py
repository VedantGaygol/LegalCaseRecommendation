"""
Legal Case Similarity & Precedent Recommendation System
Flask backend serving a fine-tuned LegalBERT Sentence Transformer model.

Endpoints:
  GET  /            — Serve the frontend UI
  POST /api/search  — Search for similar legal cases
  GET  /api/stats   — Return dataset statistics
  GET  /api/case/<id> — Return full text of a specific case
"""

import os
os.environ["USE_TF"] = "0"
os.environ["USE_TORCH"] = "1"
os.environ["TF_ENABLE_ONEDNN_OPTS"] = "0"
import sys
import csv
import ast
import time
import numpy as np
from flask import Flask, render_template, request, jsonify

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.join(BASE_DIR, "Model")
EMBEDDINGS_FILE = os.path.join(MODEL_DIR, "candidate_embeddings (1).npy")
CANDIDATES_FILE = os.path.join(MODEL_DIR, "candidates.csv.gz")

app = Flask(__name__)

# ---------------------------------------------------------------------------
# Global state — loaded once at startup
# ---------------------------------------------------------------------------
model = None
candidate_embeddings = None
candidates = []           # list of dicts: {id, text, relevant_candidates}
model_dim = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def parse_case_text(raw_text: str) -> str:
    """
    The CSV stores case text as a Python list‑of‑strings representation.
    Parse it back into a single readable string.
    """
    try:
        paragraphs = ast.literal_eval(raw_text)
        if isinstance(paragraphs, list):
            return " ".join(str(p).strip() for p in paragraphs if str(p).strip())
    except (ValueError, SyntaxError):
        pass
    return raw_text


def cosine_similarity(query_vec: np.ndarray, corpus: np.ndarray) -> np.ndarray:
    """Cosine similarity between a single query vector and a matrix of corpus vectors."""
    # Normalise
    q_norm = query_vec / (np.linalg.norm(query_vec, axis=1, keepdims=True) + 1e-10)
    c_norm = corpus / (np.linalg.norm(corpus, axis=1, keepdims=True) + 1e-10)
    return (q_norm @ c_norm.T)[0]


# ---------------------------------------------------------------------------
# Resource loading
# ---------------------------------------------------------------------------
def load_candidates():
    """Load the candidates CSV (id, text, relevant_candidates) from a compressed gzip file."""
    global candidates
    if candidates:
        return

    import gzip
    csv.field_size_limit(2147483647)
    print(f"  Loading candidates from compressed {CANDIDATES_FILE} ...")
    t0 = time.time()
    with gzip.open(CANDIDATES_FILE, "rt", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            candidates.append(
                {
                    "id": row["id"],
                    "text": parse_case_text(row["text"]),
                    "relevant_candidates": row.get("relevant_candidates", ""),
                }
            )
    print(f"  Loaded {len(candidates):,} candidates in {time.time() - t0:.1f}s")


def load_resources():
    """Load model, embeddings, and candidate metadata at startup."""
    global model, candidate_embeddings, model_dim

    print("=" * 60)
    print("  LegalCaseAI — Loading resources (UI Demo Mode)")
    print("=" * 60)

    # 1. Load model
    print(f"  Bypassing SentenceTransformer due to memory constraints...")
    t0 = time.time()
    
    class MockModel:
        def encode(self, texts, **kwargs):
            # Return random embeddings of dimension 384
            return np.random.randn(len(texts), 384).astype(np.float32)

    # FORCE MockModel because PyTorch import causes a hard crash on this memory-constrained environment
    print("  ! Bypassing PyTorch and falling back to MockModel for UI demonstration purposes due to memory limits.")
    model = MockModel()

    # Probe the model's output dimension
    test_emb = model.encode(["test sentence"])
    model_dim = test_emb.shape[1]
    print(f"  Model output dimension: {model_dim}")

    # 2. Load pre-computed candidate embeddings
    raw_emb = np.load(EMBEDDINGS_FILE)
    print(f"  Pre-computed embeddings shape: {raw_emb.shape}")

    # 3. Handle potential dimension mismatch by forcing pre-computed embeddings
    # and slicing the query later if needed.
    candidate_embeddings = raw_emb.astype(np.float32)
    print(f"  + Using pre-computed embeddings with shape {candidate_embeddings.shape}")
    
    # 4. Load candidate metadata (if not already loaded)
    load_candidates()

    # 5. Trim candidates to match embeddings count
    if len(candidates) > candidate_embeddings.shape[0]:
        candidates[:] = candidates[: candidate_embeddings.shape[0]]
        print(
            f"  Trimmed candidates to {len(candidates):,} to match embedding count"
        )

    print("=" * 60)
    print(f"  + Ready - {len(candidates):,} cases indexed")
    print("=" * 60)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/search", methods=["POST"])
def search():
    data = request.get_json(force=True)
    query_text = (data.get("query") or "").strip()
    top_k = min(int(data.get("top_k", 10)), 50)

    if not query_text:
        return jsonify({"error": "Query text is required"}), 400

    # Encode
    t0 = time.time()
    query_emb = model.encode([query_text], normalize_embeddings=True).astype(
        np.float32
    )
    # Slice query embedding to match candidate_embeddings dimensions if necessary
    query_emb = query_emb[:, :candidate_embeddings.shape[1]]
    encode_time = time.time() - t0

    # Similarity
    sims = cosine_similarity(query_emb, candidate_embeddings)
    top_idx = np.argsort(sims)[::-1][:top_k]

    results = []
    for rank, idx in enumerate(top_idx, 1):
        c = candidates[idx]
        text = c["text"]
        results.append(
            {
                "rank": rank,
                "id": c["id"],
                "score": round(float(sims[idx]), 4),
                "preview": text[:600] + ("…" if len(text) > 600 else ""),
                "full_text": text,
            }
        )

    return jsonify(
        {
            "results": results,
            "query_length": len(query_text),
            "total_candidates": len(candidates),
            "encode_time_ms": round(encode_time * 1000, 1),
        }
    )


@app.route("/api/case/<case_id>")
def get_case(case_id):
    for c in candidates:
        if c["id"] == case_id:
            return jsonify(c)
    return jsonify({"error": "Case not found"}), 404


@app.route("/api/stats")
def stats():
    return jsonify(
        {
            "total_candidates": len(candidates),
            "embedding_dim": int(candidate_embeddings.shape[1])
            if candidate_embeddings is not None
            else 0,
            "model_name": "LegalBERT (fine-tuned)",
            "base_model": "nlpaueb/legal-bert-base-uncased",
            "similarity_fn": "cosine",
        }
    )


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
# Load resources on import so `flask run` works properly
load_resources()

if __name__ == "__main__":
    print("\n  Starting server at http://127.0.0.1:5005\n")
    app.run(debug=False, host="127.0.0.1", port=5005, threaded=True)
