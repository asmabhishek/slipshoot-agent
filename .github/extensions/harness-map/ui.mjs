export function renderHtml() {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Harness Map</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #0f141b;
    --panel: #161d27;
    --panel2: #1c2532;
    --border: #2a3648;
    --text: #e6edf3;
    --muted: #9aa7b8;
    --accent: #60a5fa;
    --agent: #68a7ff;
    --skill: #bd91ff;
    --instruction: #57c5a1;
    --hook: #ffb86b;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f6f8fa; --panel: #fff; --panel2: #f0f4f8; --border: #d0d7de;
      --text: #1f2328; --muted: #57606a; --accent: #0969da;
      --agent: #0969da; --skill: #8250df; --instruction: #1a7f37; --hook: #bc4c00;
    }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  button, input { font: inherit; color: inherit; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .app { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; background: var(--panel); border-bottom: 1px solid var(--border); }
  h1 { margin: 0; font-size: 17px; }
  .subtitle { margin: 3px 0 0; color: var(--muted); font-size: 12px; }
  .header-actions { display: flex; align-items: center; gap: 10px; }
  .status { color: var(--muted); font-size: 12px; }
  .btn { border: 1px solid var(--border); background: var(--panel2); border-radius: 7px; padding: 6px 11px; cursor: pointer; }
  .btn:hover { border-color: var(--accent); }
  .summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding: 10px 16px; }
  .metric { background: var(--panel); border: 1px solid var(--border); border-radius: 9px; padding: 8px 11px; }
  .metric strong { display: block; font-size: 20px; }
  .metric span { color: var(--muted); font-size: 11px; }
  .toolbar { display: flex; gap: 10px; align-items: center; padding: 0 16px 10px; }
  .toolbar input { background: var(--panel); border: 1px solid var(--border); border-radius: 7px; padding: 7px 9px; width: min(420px, 70vw); }
  .content { display: grid; grid-template-columns: minmax(0, 1fr) 320px; min-height: 0; flex: 1; border-top: 1px solid var(--border); }
  .map { overflow: auto; padding: 14px; display: grid; grid-template-columns: repeat(4, minmax(210px, 1fr)); gap: 12px; align-content: start; }
  .lane { min-width: 0; }
  .lane h2 { display: flex; justify-content: space-between; align-items: center; margin: 0 0 8px; padding: 8px 10px; background: var(--panel2); border: 1px solid var(--border); border-radius: 8px; font-size: 13px; }
  .lane-count { color: var(--muted); font-size: 11px; font-weight: 400; }
  .lane[data-kind="agent"] h2 { border-left: 3px solid var(--agent); }
  .lane[data-kind="skill"] h2 { border-left: 3px solid var(--skill); }
  .lane[data-kind="instruction"] h2 { border-left: 3px solid var(--instruction); }
  .lane[data-kind="hook"] h2 { border-left: 3px solid var(--hook); }
  .node-list { display: flex; flex-direction: column; gap: 7px; }
  .node { display: block; width: 100%; text-align: left; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 9px 10px; cursor: pointer; }
  .node:hover, .node[aria-pressed="true"] { border-color: var(--accent); }
  .node-title { display: block; font-weight: 600; margin-bottom: 3px; }
  .node-path { display: block; color: var(--muted); font: 10px/1.4 ui-monospace, Consolas, monospace; overflow-wrap: anywhere; }
  .node-description { display: block; color: var(--muted); margin-top: 5px; font-size: 11px; }
  .empty-lane { color: var(--muted); background: var(--panel); border: 1px dashed var(--border); border-radius: 8px; padding: 11px; font-size: 12px; }
  aside { overflow-y: auto; padding: 14px; background: var(--panel); border-left: 1px solid var(--border); }
  aside h2 { font-size: 15px; margin: 0 0 10px; }
  .detail-path { color: var(--muted); overflow-wrap: anywhere; font: 11px ui-monospace, Consolas, monospace; }
  .detail-description { white-space: pre-wrap; margin: 10px 0; }
  .relation { display: block; width: 100%; text-align: left; margin: 5px 0; padding: 7px 8px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel2); cursor: pointer; }
  .scan-info { border-top: 1px solid var(--border); margin-top: 14px; padding-top: 10px; color: var(--muted); font-size: 11px; }
  .empty-detail { color: var(--muted); }
  @media (max-width: 900px) {
    .content { grid-template-columns: 1fr; grid-template-rows: 1fr 240px; }
    aside { border-left: 0; border-top: 1px solid var(--border); }
    .map { grid-template-columns: repeat(2, minmax(200px, 1fr)); }
  }
  @media (max-width: 520px) {
    .summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .map { grid-template-columns: 1fr; }
    .status { display: none; }
  }
</style>
</head>
<body>
<main class="app">
  <header>
    <div><h1>Harness Map</h1><p class="subtitle" id="rootPath">Scanning workspace…</p></div>
    <div class="header-actions"><span class="status" id="status" role="status" aria-live="polite">Loading</span><button class="btn" id="refresh" type="button">Refresh map</button></div>
  </header>
  <section class="summary" id="summary" aria-label="Harness file counts"></section>
  <div class="toolbar"><label for="search">Filter nodes</label><input id="search" type="search" placeholder="Search names, paths, or descriptions" /></div>
  <div class="content">
    <section class="map" id="map" aria-label="Harness relationship map"></section>
    <aside id="detail" aria-label="Selected node details"><p class="empty-detail">Select a card to inspect its details and related files.</p></aside>
  </div>
</main>
<script>
(() => {
  const kinds = ['agent', 'skill', 'instruction', 'hook'];
  const labels = { agent: 'Agents', skill: 'Skills', instruction: 'Instructions', hook: 'Hooks' };
  const summary = document.getElementById('summary');
  const map = document.getElementById('map');
  const detail = document.getElementById('detail');
  const rootPath = document.getElementById('rootPath');
  const status = document.getElementById('status');
  const search = document.getElementById('search');
  let current = null;
  let selectedId = '';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  async function request(url, method) {
    const response = await fetch(url, { method });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Unable to load harness map');
    return body;
  }

  function renderSummary(data) {
    summary.replaceChildren();
    for (const kind of kinds) {
      const box = el('div', 'metric');
      box.append(el('strong', '', String(data.counts[kind] || 0)));
      box.append(el('span', '', labels[kind]));
      summary.append(box);
    }
  }

  function renderDetail(node) {
    detail.replaceChildren();
    if (!node) {
      detail.append(el('p', 'empty-detail', 'Select a card to inspect its details and related files.'));
      return;
    }
    detail.append(el('h2', '', node.title));
    detail.append(el('div', 'detail-path', node.path));
    detail.append(el('p', 'detail-description', node.description || 'No description found in this file.'));
    const related = current.edges.filter(edge => edge.from === node.id || edge.to === node.id);
    const heading = el('h3', '', 'Related files');
    detail.append(heading);
    if (!related.length) {
      detail.append(el('p', 'empty-detail', 'No explicit links to other harness files were found.'));
    } else {
      for (const edge of related) {
        const otherId = edge.from === node.id ? edge.to : edge.from;
        const other = current.nodes.find(item => item.id === otherId);
        if (!other) continue;
        const relation = el('button', 'relation', (edge.from === node.id ? 'mentions → ' : 'mentioned by ← ') + other.title);
        relation.type = 'button';
        relation.addEventListener('click', () => selectNode(other.id));
        detail.append(relation);
      }
    }
    detail.append(el('div', 'scan-info', 'Kind: ' + labels[node.kind] + ' · Scanned: ' + new Date(current.scannedAt).toLocaleString()));
  }

  function selectNode(id) {
    selectedId = id;
    const node = current.nodes.find(item => item.id === id);
    renderDetail(node);
    for (const button of map.querySelectorAll('.node')) {
      button.setAttribute('aria-pressed', String(button.dataset.id === id));
    }
  }

  function renderMap() {
    map.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const visible = current.nodes.filter(node => !query || (node.title + ' ' + node.path + ' ' + node.description).toLowerCase().includes(query));
    for (const kind of kinds) {
      const lane = el('section', 'lane');
      lane.dataset.kind = kind;
      const nodes = visible.filter(node => node.kind === kind);
      const heading = el('h2');
      heading.append(el('span', '', labels[kind]));
      heading.append(el('span', 'lane-count', String(nodes.length)));
      lane.append(heading);
      const list = el('div', 'node-list');
      if (!nodes.length) {
        const message = kind === 'hook' && current.counts.hook === 0
          ? 'No hook files or hook configuration detected. Add one to the workspace and refresh.'
          : 'No matching files.';
        list.append(el('div', 'empty-lane', message));
      }
      for (const node of nodes) {
        const button = el('button', 'node');
        button.type = 'button';
        button.dataset.id = node.id;
        button.setAttribute('aria-pressed', String(node.id === selectedId));
        button.append(el('span', 'node-title', node.title));
        button.append(el('span', 'node-path', node.path));
        if (node.description) button.append(el('span', 'node-description', node.description));
        button.addEventListener('click', () => selectNode(node.id));
        list.append(button);
      }
      lane.append(list);
      map.append(lane);
    }
    if (selectedId && current.nodes.some(node => node.id === selectedId)) selectNode(selectedId);
    else renderDetail(null);
  }

  function applyMap(data, message) {
    current = data;
    rootPath.textContent = data.root;
    renderSummary(data);
    renderMap();
    status.textContent = message || (data.nodes.length + ' files · ' + data.edges.length + ' links');
  }

  document.getElementById('refresh').addEventListener('click', async () => {
    status.textContent = 'Refreshing…';
    try { applyMap(await request('/api/refresh', 'POST'), 'Map refreshed'); }
    catch (error) { status.textContent = error.message; }
  });
  search.addEventListener('input', renderMap);

  async function init() {
    try {
      applyMap(await request('/api/map'));
      const events = new EventSource('/api/events');
      events.addEventListener('map', event => {
        try { applyMap(JSON.parse(event.data), 'Map updated'); }
        catch { status.textContent = 'Received an invalid map update'; }
      });
    } catch (error) {
      status.textContent = error.message;
    }
  }
  init();
})();
</script>
</body>
</html>`;
}
