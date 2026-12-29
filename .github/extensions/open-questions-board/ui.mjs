export function renderHtml() {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Open Questions Board</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #0f141b;
    --panel: #161d27;
    --panel-2: #1c2532;
    --border: #2a3648;
    --text: #e6edf3;
    --muted: #9aa7b8;
    --accent: #3b82f6;
    --accent-hover: #2563eb;
    --open-bg: rgba(245, 158, 11, 0.16);
    --open-fg: #fbbf24;
    --resolved-bg: rgba(16, 185, 129, 0.16);
    --resolved-fg: #34d399;
    --defaulted-bg: rgba(59, 130, 246, 0.16);
    --defaulted-fg: #60a5fa;
    --deferred-bg: rgba(168, 85, 247, 0.16);
    --deferred-fg: #c084fc;
    --superseded-bg: rgba(148, 163, 184, 0.16);
    --superseded-fg: #94a3b8;
    --danger: #f87171;
    --radius: 10px;
  }

  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f6f8fa;
      --panel: #ffffff;
      --panel-2: #f0f4f8;
      --border: #d0d7de;
      --text: #1f2328;
      --muted: #57606a;
      --accent: #0969da;
      --accent-hover: #0550ae;
      --open-bg: #fff8c5;
      --open-fg: #9a6700;
      --resolved-bg: #dafbe1;
      --resolved-fg: #1a7f37;
      --defaulted-bg: #ddf4ff;
      --defaulted-fg: #0969da;
      --deferred-bg: #fbefff;
      --deferred-fg: #8250df;
      --superseded-bg: #eaeef2;
      --superseded-fg: #57606a;
      --danger: #cf222e;
    }
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13px;
    line-height: 1.45;
  }

  button, input, select, textarea {
    font: inherit;
    color: inherit;
  }

  :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .title-block {
    min-width: 0;
  }

  .title-block h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .file-path {
    margin: 2px 0 0;
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .status-banner {
    font-size: 12px;
    color: var(--muted);
    padding: 4px 8px;
    border-radius: 6px;
    background: var(--panel-2);
    max-width: 260px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .status-banner.error {
    color: var(--danger);
  }

  .btn {
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    padding: 6px 11px;
    border-radius: 7px;
    cursor: pointer;
    font-weight: 500;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .btn-primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }

  .kpi-bar {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 8px;
    padding: 10px 16px;
    background: var(--bg);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .kpi {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--panel);
    cursor: pointer;
    text-align: left;
  }

  .kpi[aria-pressed="true"] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .kpi-label {
    font-size: 11px;
    color: var(--muted);
    font-weight: 500;
  }

  .kpi-count {
    font-size: 18px;
    font-weight: 700;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .filter-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .filter-group label {
    font-size: 12px;
    color: var(--muted);
  }

  .filters input, .filters select {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 5px 9px;
  }

  .search-group {
    flex: 1 1 220px;
  }

  .search-group input {
    width: 100%;
  }

  .workspace {
    display: grid;
    grid-template-columns: minmax(300px, 44%) 1fr;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .list-pane {
    border-right: 1px solid var(--border);
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .q-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    text-align: left;
    padding: 10px 12px;
    border-radius: var(--radius);
    border: 1px solid var(--border);
    background: var(--panel);
    cursor: pointer;
  }

  .q-card:hover {
    border-color: var(--accent);
  }

  .q-card[aria-current="true"] {
    border-color: var(--accent);
    background: var(--panel-2);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .q-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .q-id {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-weight: 700;
    font-size: 12px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }

  .pill-Open { background: var(--open-bg); color: var(--open-fg); }
  .pill-Resolved { background: var(--resolved-bg); color: var(--resolved-fg); }
  .pill-Defaulted { background: var(--defaulted-bg); color: var(--defaulted-fg); }
  .pill-Deferred { background: var(--deferred-bg); color: var(--deferred-fg); }
  .pill-Superseded { background: var(--superseded-bg); color: var(--superseded-fg); }

  .q-title {
    font-size: 13px;
    color: var(--text);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .q-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 11px;
    color: var(--muted);
  }

  .tag {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 1px 6px;
  }

  .detail-pane {
    overflow-y: auto;
    padding: 16px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .empty-state {
    color: var(--muted);
    text-align: center;
    margin: auto;
    max-width: 340px;
  }

  .detail-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 10px;
  }

  .detail-header h2 {
    margin: 0;
    font-size: 17px;
  }

  .info-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .info-box {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
  }

  .info-box.full {
    grid-column: 1 / -1;
  }

  .info-box h3 {
    margin: 0 0 4px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }

  .info-box p {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .editor-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px;
  }

  .form-row {
    display: grid;
    grid-template-columns: 180px 1fr;
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .field label {
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }

  .field input, .field select, .field textarea {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 7px 9px;
    width: 100%;
  }

  .field textarea {
    min-height: 92px;
    resize: vertical;
  }

  .form-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .protocol-note {
    font-size: 12px;
    color: var(--muted);
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 9px 12px;
  }

  dialog {
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px;
    width: min(520px, 92vw);
  }

  dialog::backdrop {
    background: rgba(0, 0, 0, 0.55);
  }

  dialog h2 {
    margin: 0 0 12px;
    font-size: 16px;
  }

  .dialog-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  @media (max-width: 780px) {
    .kpi-bar { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .workspace { grid-template-columns: 1fr; grid-template-rows: 42% 1fr; }
    .list-pane { border-right: none; border-bottom: 1px solid var(--border); }
    .form-row { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="app">
  <header>
    <div class="title-block">
      <h1 id="docTitle">Open Questions Board</h1>
      <p class="file-path" id="filePath"></p>
    </div>
    <div class="header-actions">
      <div id="statusBanner" class="status-banner" role="status" aria-live="polite">Loading…</div>
      <button type="button" class="btn" id="reloadBtn">Reload</button>
      <button type="button" class="btn btn-primary" id="newQuestionBtn">+ New Question</button>
    </div>
  </header>

  <nav class="kpi-bar" aria-label="Filter by status" id="kpiBar"></nav>

  <section class="filters" aria-label="Question filters">
    <div class="filter-group">
      <label for="partFilter">Part</label>
      <select id="partFilter"></select>
    </div>
    <div class="filter-group">
      <label for="tierFilter">Priority</label>
      <select id="tierFilter"></select>
    </div>
    <div class="filter-group search-group">
      <label for="searchInput">Search</label>
      <input id="searchInput" type="search" placeholder="Filter by ID, question, blocks, or answer…" />
    </div>
  </section>

  <main class="workspace">
    <section class="list-pane" aria-label="Open questions list" id="questionList"></section>
    <aside class="detail-pane" aria-label="Question details" id="detailPane"></aside>
  </main>
</div>

<dialog id="addDialog" aria-labelledby="addDialogTitle">
  <h2 id="addDialogTitle">Add Open Question</h2>
  <form id="addForm" class="dialog-form">
    <div class="form-row">
      <div class="field">
        <label for="addPart">Part</label>
        <select id="addPart" required></select>
      </div>
      <div class="field">
        <label for="addId">Question ID</label>
        <input id="addId" type="text" placeholder="OQ-B23" required />
      </div>
    </div>
    <div class="field">
      <label for="addQuestion">Question</label>
      <textarea id="addQuestion" required placeholder="Describe the decision needed…"></textarea>
    </div>
    <div class="field">
      <label for="addDefault">Recommended default</label>
      <textarea id="addDefault" required placeholder="Provisional default if unanswered…"></textarea>
    </div>
    <div class="form-row">
      <div class="field">
        <label for="addBlocks">Blocks</label>
        <input id="addBlocks" type="text" value="—" />
      </div>
      <div class="field">
        <label for="addUpdate">Update on resolution</label>
        <input id="addUpdate" type="text" value="—" />
      </div>
    </div>
    <div class="field">
      <label for="addBy">Added by (optional)</label>
      <input id="addBy" type="text" placeholder="Business owner" />
    </div>
    <div class="form-actions">
      <button type="submit" class="btn btn-primary">Add Question</button>
      <button type="button" class="btn" id="cancelAddBtn">Cancel</button>
    </div>
  </form>
</dialog>

<script>
(() => {
  const STATUSES = ['All', 'Open', 'Resolved', 'Defaulted', 'Deferred', 'Superseded'];
  let state = null;
  let searchTimer = null;

  const docTitleEl = document.getElementById('docTitle');
  const filePathEl = document.getElementById('filePath');
  const statusBannerEl = document.getElementById('statusBanner');
  const kpiBarEl = document.getElementById('kpiBar');
  const partFilterEl = document.getElementById('partFilter');
  const tierFilterEl = document.getElementById('tierFilter');
  const searchInputEl = document.getElementById('searchInput');
  const questionListEl = document.getElementById('questionList');
  const detailPaneEl = document.getElementById('detailPane');
  const reloadBtn = document.getElementById('reloadBtn');
  const newQuestionBtn = document.getElementById('newQuestionBtn');
  const addDialog = document.getElementById('addDialog');
  const addForm = document.getElementById('addForm');
  const cancelAddBtn = document.getElementById('cancelAddBtn');

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stripMarkdownBold(text) {
    return String(text ?? '').replace(/\\*\\*/g, '');
  }

  function setStatus(message, isError = false) {
    statusBannerEl.textContent = message;
    statusBannerEl.classList.toggle('error', isError);
  }

  async function api(url, method = 'GET', body = undefined) {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = await res.json();
    if (!res.ok) {
      throw new Error(payload.error || 'Request failed');
    }
    return payload;
  }

  function renderKpis() {
    const counts = state.summary.statusCounts;
    const active = state.view.status;
    kpiBarEl.innerHTML = STATUSES.map(st => {
      const pressed = active === st ? 'true' : 'false';
      const count = counts[st] ?? 0;
      return \`<button type="button" class="kpi" data-status="\${escapeHtml(st)}" aria-pressed="\${pressed}">
        <span class="kpi-label">\${escapeHtml(st)}</span>
        <span class="kpi-count">\${count}</span>
      </button>\`;
    }).join('');

    for (const btn of kpiBarEl.querySelectorAll('button.kpi')) {
      btn.addEventListener('click', () => updateFilters({ status: btn.dataset.status }));
    }
  }

  function renderFilterControls() {
    const parts = [{ key: 'All', label: 'All parts' }, ...state.summary.parts.map(p => ({ key: p.key, label: \`Part \${p.key}\` }))];
    partFilterEl.innerHTML = parts.map(p => \`<option value="\${escapeHtml(p.key)}">\${escapeHtml(p.label)}</option>\`).join('');
    partFilterEl.value = state.view.part;

    const tiers = [{ label: 'All', display: 'All priorities' }, ...state.summary.tiers.map(t => ({ label: t.label, display: t.label }))];
    tierFilterEl.innerHTML = tiers.map(t => \`<option value="\${escapeHtml(t.label)}">\${escapeHtml(t.display)}</option>\`).join('');
    tierFilterEl.value = state.view.tier;

    if (document.activeElement !== searchInputEl) {
      searchInputEl.value = state.view.search;
    }

    const addPartEl = document.getElementById('addPart');
    addPartEl.innerHTML = state.summary.parts.map(p => \`<option value="\${escapeHtml(p.key)}">\${escapeHtml(p.label)}</option>\`).join('');
  }

  function getSelectedQuestion() {
    const list = state.summary.questions;
    if (!list.length) return null;
    if (state.view.selectedId) {
      const found = list.find(q => q.id === state.view.selectedId);
      if (found) return found;
    }
    return list[0];
  }

  function renderList() {
    const list = state.summary.questions;
    const selected = getSelectedQuestion();
    if (!list.length) {
      questionListEl.innerHTML = '<div class="empty-state">No questions match the current filters.</div>';
      return;
    }
    questionListEl.innerHTML = list.map(q => {
      const isSelected = selected && selected.id === q.id;
      const tierTag = q.tier ? \`<span class="tag">\${escapeHtml(q.tier)}</span>\` : '';
      const blocksTag = q.blocks && q.blocks !== '—' ? \`<span class="tag">Blocks: \${escapeHtml(q.blocks)}</span>\` : '';
      return \`<button type="button" class="q-card" data-id="\${escapeHtml(q.id)}" aria-current="\${isSelected ? 'true' : 'false'}">
        <div class="q-card-top">
          <span class="q-id">\${escapeHtml(q.id)}</span>
          <span class="pill pill-\${escapeHtml(q.status)}">\${escapeHtml(q.status)}</span>
        </div>
        <div class="q-title">\${escapeHtml(stripMarkdownBold(q.question))}</div>
        <div class="q-meta">
          <span class="tag">Part \${escapeHtml(q.partKey)}</span>
          \${tierTag}
          \${blocksTag}
        </div>
      </button>\`;
    }).join('');

    for (const card of questionListEl.querySelectorAll('button.q-card')) {
      card.addEventListener('click', () => updateFilters({ selectedId: card.dataset.id }));
    }
  }

  function renderDetail() {
    const q = getSelectedQuestion();
    if (!q) {
      detailPaneEl.innerHTML = '<div class="empty-state">Select a question from the list to inspect or update it.</div>';
      return;
    }

    const statusOptions = STATUSES.slice(1).map(st =>
      \`<option value="\${escapeHtml(st)}" \${st === q.status ? 'selected' : ''}>\${escapeHtml(st)}</option>\`
    ).join('');

    detailPaneEl.innerHTML = \`
      <div class="detail-header">
        <h2>\${escapeHtml(q.id)} <span class="pill pill-\${escapeHtml(q.status)}">\${escapeHtml(q.status)}</span></h2>
        <span class="tag">\${escapeHtml(q.partLabel)}</span>
      </div>

      <div class="info-grid">
        <div class="info-box full">
          <h3>Question</h3>
          <p>\${escapeHtml(stripMarkdownBold(q.question))}</p>
        </div>
        <div class="info-box full">
          <h3>Recommended default</h3>
          <p>\${escapeHtml(q.recommendedDefault)}</p>
        </div>
        <div class="info-box">
          <h3>Blocks</h3>
          <p>\${escapeHtml(q.blocks || '—')}</p>
        </div>
        <div class="info-box">
          <h3>Update on resolution</h3>
          <p>\${escapeHtml(q.updateOnResolution || '—')}</p>
        </div>
      </div>

      <form id="editForm" class="editor-form">
        <div class="form-row">
          <div class="field">
            <label for="editStatus">Status</label>
            <select id="editStatus">\${statusOptions}</select>
          </div>
          <div class="field">
            <label for="editBy">Decided by (optional)</label>
            <input id="editBy" type="text" placeholder="e.g. business owner" />
          </div>
        </div>
        <div class="field">
          <label for="editAnswer">Answer / decision</label>
          <textarea id="editAnswer" placeholder="Record the decision, date, and who decided…">\${escapeHtml(q.answer)}</textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Save decision</button>
          <button type="button" class="btn" id="acceptDefaultBtn">Accept default</button>
          <button type="button" class="btn" id="deferBtn">Defer</button>
          <button type="button" class="btn" id="reopenBtn">Reopen</button>
        </div>
      </form>

      <div class="protocol-note">
        <strong>Resolution protocol:</strong> Saving here updates <code>Open_Questions.md</code> immediately. After resolving a question, run <code>requirements-steward</code> or <code>/resolve-open-questions</code> to cascade changes into the requirements doc and foundation stories.
      </div>
    \`;

    const editForm = document.getElementById('editForm');
    const editStatus = document.getElementById('editStatus');
    const editBy = document.getElementById('editBy');
    const editAnswer = document.getElementById('editAnswer');

    editForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        setStatus(\`Saving \${q.id}…\`);
        const next = await api('/api/questions/update', 'POST', {
          id: q.id,
          status: editStatus.value,
          answer: editAnswer.value,
          decidedBy: editBy.value.trim() || undefined,
        });
        applyState(next, \`Saved \${q.id}\`);
      } catch (err) {
        setStatus(err.message, true);
      }
    });

    document.getElementById('acceptDefaultBtn').addEventListener('click', async () => {
      try {
        setStatus(\`Accepting default for \${q.id}…\`);
        const next = await api('/api/questions/default', 'POST', {
          id: q.id,
          decidedBy: editBy.value.trim() || undefined,
        });
        applyState(next, \`Defaulted \${q.id}\`);
      } catch (err) {
        setStatus(err.message, true);
      }
    });

    document.getElementById('deferBtn').addEventListener('click', async () => {
      try {
        setStatus(\`Deferring \${q.id}…\`);
        const answerText = editAnswer.value.trim() || 'Deferred for later review.';
        const next = await api('/api/questions/update', 'POST', {
          id: q.id,
          status: 'Deferred',
          answer: answerText,
          decidedBy: editBy.value.trim() || undefined,
        });
        applyState(next, \`Deferred \${q.id}\`);
      } catch (err) {
        setStatus(err.message, true);
      }
    });

    document.getElementById('reopenBtn').addEventListener('click', async () => {
      try {
        setStatus(\`Reopening \${q.id}…\`);
        const next = await api('/api/questions/update', 'POST', {
          id: q.id,
          status: 'Open',
          answer: editAnswer.value,
          decidedBy: editBy.value.trim() || undefined,
        });
        applyState(next, \`Reopened \${q.id}\`);
      } catch (err) {
        setStatus(err.message, true);
      }
    });
  }

  function applyState(nextState, message) {
    state = nextState;
    docTitleEl.textContent = state.summary.title || 'Open Questions Board';
    filePathEl.textContent = state.filePath;
    renderKpis();
    renderFilterControls();
    renderList();
    renderDetail();
    setStatus(message || \`Showing \${state.summary.filteredCount} of \${state.summary.totalCount} questions\`);
  }

  async function updateFilters(patch) {
    try {
      const next = await api('/api/filters', 'POST', patch);
      applyState(next);
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  partFilterEl.addEventListener('change', () => updateFilters({ part: partFilterEl.value }));
  tierFilterEl.addEventListener('change', () => updateFilters({ tier: tierFilterEl.value }));
  searchInputEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => updateFilters({ search: searchInputEl.value }), 160);
  });

  reloadBtn.addEventListener('click', async () => {
    try {
      setStatus('Reloading file…');
      const next = await api('/api/reload', 'POST', {});
      applyState(next, 'Reloaded from disk');
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  newQuestionBtn.addEventListener('click', () => {
    addForm.reset();
    document.getElementById('addBlocks').value = '—';
    document.getElementById('addUpdate').value = '—';
    addDialog.showModal();
  });

  cancelAddBtn.addEventListener('click', () => addDialog.close());

  addForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      setStatus('Adding question…');
      const next = await api('/api/questions/add', 'POST', {
        part: document.getElementById('addPart').value,
        id: document.getElementById('addId').value.trim(),
        question: document.getElementById('addQuestion').value.trim(),
        recommendedDefault: document.getElementById('addDefault').value.trim(),
        blocks: document.getElementById('addBlocks').value.trim() || '—',
        updateOnResolution: document.getElementById('addUpdate').value.trim() || '—',
        decidedBy: document.getElementById('addBy').value.trim() || undefined,
      });
      addDialog.close();
      applyState(next, 'Question added');
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  async function init() {
    try {
      const initial = await api('/api/state');
      applyState(initial);
    } catch (err) {
      setStatus(err.message, true);
    }

    const events = new EventSource('/api/events');
    events.addEventListener('state', (ev) => {
      try {
        const next = JSON.parse(ev.data);
        applyState(next, 'Synced');
      } catch {
        // Ignore malformed SSE payload
      }
    });
  }

  init();
})();
</script>
</body>
</html>`;
}
