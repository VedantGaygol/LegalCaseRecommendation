/**
 * Legal Case Similarity & Precedent Recommendation
 * Client-side application logic for Light Theme UI
 */

// ─── Sample Case Excerpts ───────────────────────────────────────────────────
const SAMPLES = [
  `The appellant was convicted under Section 302 of the Indian Penal Code for the murder of the deceased. The prosecution case was that the appellant had a long-standing property dispute with the deceased. On the date of the incident, the appellant attacked the deceased with a sharp weapon causing fatal injuries. The trial court relied on the testimony of two eyewitnesses and circumstantial evidence including the recovery of the weapon.`,

  `This petition challenges the constitutional validity of the amendments made to the Goods and Services Tax Act. The petitioner, a registered dealer, contends that the retrospective application of the amended provisions violates Article 14 and Article 19(1)(g) of the Constitution. The impugned amendment seeks to impose additional compliance requirements and penalties without providing adequate notice or transition period to the affected parties.`,

  `The plaintiff filed a suit for specific performance of a contract for sale of immovable property. The defendant agreed to sell the suit property for a consideration of Rs. 50 lakhs. An agreement of sale was executed and earnest money was paid. The defendant subsequently refused to execute the sale deed on the ground that the market value of the property had substantially increased. The trial court decreed the suit in favour of the plaintiff.`
];

// ─── DOM Element References ─────────────────────────────────────────────────
const els = {
  queryInput:       () => document.getElementById('query-input'),
  clearBtn:         () => document.getElementById('clear-btn'),
  topKSlider:       () => document.getElementById('top-k-slider'),
  topKValue:        () => document.getElementById('top-k-value'),
  searchBtn:        () => document.getElementById('search-btn'),
  searchBtnText:    () => document.getElementById('search-btn-text'),
  resultsList:      () => document.getElementById('results-list'),
  resultsCount:     () => document.getElementById('results-count'),
  resultsHeader:    () => document.getElementById('results-header'),
  resultsTime:      () => document.getElementById('results-time'),
  loadingIndicator: () => document.getElementById('loading-indicator'),
  emptyState:       () => document.getElementById('empty-state'),
  statCases:        () => document.getElementById('stat-cases'),
  statDims:         () => document.getElementById('stat-dims'),
  statModel:        () => document.getElementById('stat-model'),
};

// ─── Utility: HTML Escaping ─────────────────────────────────────────────────
function escapeHtml(text) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return String(text).replace(/[&<>"']/g, (ch) => map[ch]);
}

// ─── Utility: Toast Notifications ───────────────────────────────────────────
function showToast(message, isError = false) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' toast--error' : ''}`;
  toast.textContent = message;
  container.appendChild(toast);

  // Trigger animation
  requestAnimationFrame(() => toast.classList.add('toast--visible'));

  // Auto dismiss
  setTimeout(() => {
    toast.classList.remove('toast--visible');
    toast.addEventListener('transitionend', () => toast.remove());
    setTimeout(() => toast.remove(), 500);
  }, 3000);
}

// ─── Score Category and Color Helpers ────────────────────────────────────────
function getScoreCategory(score) {
  if (score >= 0.7) return 'high';
  if (score >= 0.4) return 'medium';
  return 'low';
}

function getScoreColor(score) {
  if (score >= 0.7) return '#059669'; // emerald-600
  if (score >= 0.4) return '#d97706'; // amber-600
  return '#dc2626'; // red-600
}

// ─── Stats Loading ──────────────────────────────────────────────────────────
async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) throw new Error(`Stats request failed (${res.status})`);

    const data = await res.json();

    const statCases = els.statCases();
    const statDims  = els.statDims();
    const statModel = els.statModel();

    if (statCases) statCases.textContent = data.total_candidates?.toLocaleString() ?? '—';
    if (statDims)  statDims.textContent  = data.embedding_dim?.toLocaleString()   ?? '—';
    if (statModel) {
      // Clean up display name
      statModel.textContent = data.model_name === 'LegalBERT (fine-tuned)' ? 'LegalBERT' : (data.model_name ?? '—');
    }
  } catch (err) {
    console.error('Failed to load stats:', err);
    showToast('Could not load database statistics.', true);
  }
}

// ─── Search Functionality ────────────────────────────────────────────────────
async function performSearch() {
  const queryInput = els.queryInput();
  const query = queryInput.value.trim();

  if (!query) {
    queryInput.classList.add('shake');
    setTimeout(() => queryInput.classList.remove('shake'), 500);
    return;
  }

  const searchBtn     = els.searchBtn();
  const searchBtnText = els.searchBtnText();
  const topKSlider    = els.topKSlider();
  const loading       = els.loadingIndicator();
  const emptyState    = els.emptyState();
  const resultsHeader = els.resultsHeader();

  const topK = parseInt(topKSlider.value, 10);

  // Set loading state
  searchBtn.disabled = true;
  searchBtn.classList.add('search-card__btn--loading');
  searchBtnText.textContent = ''; // Hidden by CSS loading spinner

  if (loading)       loading.style.display = 'flex';
  if (emptyState)    emptyState.style.display = 'none';
  if (resultsHeader) resultsHeader.style.display = 'none';

  try {
    const res = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, top_k: topK }),
    });

    if (!res.ok) {
      const errorBody = await res.json().catch(() => null);
      throw new Error(errorBody?.error || `Search failed (${res.status})`);
    }

    const data = await res.json();
    
    // Render
    renderResults(data.results);
    
    // Update search time text
    const resultsTime = els.resultsTime();
    if (resultsTime && data.encode_time_ms !== undefined) {
      resultsTime.textContent = `in ${data.encode_time_ms}ms`;
    }
  } catch (err) {
    console.error('Search error:', err);
    showToast(err.message || 'An error occurred while matching cases.', true);
    if (emptyState) emptyState.style.display = 'block';
  } finally {
    // Restore button
    searchBtn.disabled = false;
    searchBtn.classList.remove('search-card__btn--loading');
    searchBtnText.textContent = 'Find Similar Cases';
    if (loading) loading.style.display = 'none';
  }
}

// ─── Result Rendering ───────────────────────────────────────────────────────
function renderResults(results) {
  const resultsList   = els.resultsList();
  const resultsHeader = els.resultsHeader();
  const resultsCount  = els.resultsCount();

  resultsList.innerHTML = '';

  if (resultsHeader) resultsHeader.style.display = 'flex';
  if (resultsCount)  resultsCount.textContent = `${results.length} semantic matches`;

  if (!results || results.length === 0) {
    resultsList.innerHTML =
      '<p style="text-align:center;color:var(--text-muted);padding:3rem;background:var(--bg-card);border:1px solid var(--border-light);border-radius:var(--radius-md);">No matching cases found.</p>';
    return;
  }

  results.forEach((result, index) => {
    const card = createResultCard(result, index);
    resultsList.appendChild(card);
  });
}

function createResultCard(result, index) {
  const { rank, id, score, preview, full_text } = result;
  const category = getScoreCategory(score);

  const card = document.createElement('div');
  card.className = `result-card result-card--${category}`;
  card.style.setProperty('--delay', `${index * 0.04}s`);

  // Header row
  const header = document.createElement('div');
  header.className = 'result-card__header';

  const rankEl = document.createElement('div');
  rankEl.className = 'result-card__rank';
  rankEl.textContent = rank;

  const caseIdEl = document.createElement('div');
  caseIdEl.className = 'result-card__case-id';
  caseIdEl.textContent = `ID: ${escapeHtml(id)}`;

  const scoreEl = document.createElement('div');
  scoreEl.className = `result-card__score result-card__score--${category}`;
  scoreEl.textContent = `${(score * 100).toFixed(1)}% Match`;

  header.append(rankEl, caseIdEl, scoreEl);

  // Score Progress Bar
  const scoreBar = document.createElement('div');
  scoreBar.className = 'result-card__score-bar';

  const scoreFill = document.createElement('div');
  scoreFill.className = 'result-card__score-fill';
  scoreFill.style.width = `${score * 100}%`;
  scoreFill.style.backgroundColor = getScoreColor(score);
  scoreBar.appendChild(scoreFill);

  // Excerpt Preview
  const previewEl = document.createElement('div');
  previewEl.className = 'result-card__preview';
  previewEl.textContent = preview;

  // Full expandable text
  const fullTextEl = document.createElement('div');
  fullTextEl.className = 'result-card__full-text';
  fullTextEl.textContent = full_text;

  // ── Action Buttons ──
  const actions = document.createElement('div');
  actions.className = 'result-card__actions';

  const expandBtn = document.createElement('button');
  expandBtn.className = 'action-btn expand-btn';
  expandBtn.innerHTML = `
    <svg class="icon action-btn__icon chevron-icon" viewBox="0 0 24 24" fill="currentColor">
      <path d="M11.178 19.569a.998.998 0 0 0 1.644 0l9-13A.999.999 0 0 0 21 5H3a.999.999 0 0 0-.822 1.569l9 13z"/>
    </svg>
    <span class="expand-btn-text">Expand case</span>
  `;

  const copyBtn = document.createElement('button');
  copyBtn.className = 'action-btn copy-btn';
  copyBtn.innerHTML = `
    <svg class="icon action-btn__icon" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 2H10c-1.103 0-2 .897-2 2v4H4c-1.103 0-2 .897-2 2v10c0 1.103.897 2 2 2h10c1.103 0 2-.897 2-2v-4h4c1.103 0 2-.897 2-2V4c0-1.103-.897-2-2-2zM14 20H4V10h10v10zm6-6h-4v-4c0-1.103-.897-2-2-2h-4V4h10v10z"/>
    </svg>
    <span>Copy</span>
  `;

  actions.append(expandBtn, copyBtn);

  card.append(header, scoreBar, previewEl, fullTextEl, actions);

  // Events
  expandBtn.addEventListener('click', () => {
    const isExpanding = !fullTextEl.classList.contains('expanded');
    fullTextEl.classList.toggle('expanded');
    
    // Toggle active state for rotating the chevron SVG
    expandBtn.classList.toggle('action-btn--expanded', isExpanding);
    const btnText = expandBtn.querySelector('.expand-btn-text');
    if (btnText) {
      btnText.textContent = isExpanding ? 'Collapse' : 'Expand case';
    }
    
    previewEl.style.display = isExpanding ? 'none' : '-webkit-box';
  });

  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(full_text).then(() => {
      showToast('Case text copied to clipboard.');
    }).catch(() => {
      showToast('Failed to copy text.', true);
    });
  });

  return card;
}

// ─── Initialisation ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  loadStats();

  const queryInput = els.queryInput();
  const clearBtn   = els.clearBtn();
  const searchBtn  = els.searchBtn();

  // Clear button visibility logic
  const updateClearBtnState = () => {
    if (queryInput && clearBtn) {
      if (queryInput.value.length > 0) {
        clearBtn.classList.add('search-card__clear-btn--visible');
      } else {
        clearBtn.classList.remove('search-card__clear-btn--visible');
      }
    }
  };

  if (queryInput) {
    queryInput.addEventListener('input', updateClearBtnState);

    // Ctrl+Enter hotkey
    queryInput.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        performSearch();
      }
    });
  }

  // Clear button click listener
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (queryInput) {
        queryInput.value = '';
        updateClearBtnState();
        queryInput.focus();
      }
    });
  }

  // Search button click listener
  if (searchBtn) {
    searchBtn.addEventListener('click', performSearch);
  }

  // Slider change update
  const topKSlider = els.topKSlider();
  const topKValue  = els.topKValue();
  if (topKSlider && topKValue) {
    topKSlider.addEventListener('input', () => {
      topKValue.textContent = topKSlider.value;
    });
  }

  // Sample case buttons selection
  const sampleBtns = document.querySelectorAll('.sample-btn');
  sampleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.sample, 10);
      if (queryInput && SAMPLES[idx] !== undefined) {
        queryInput.value = SAMPLES[idx];
        updateClearBtnState();
        queryInput.focus();
        queryInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });
});
