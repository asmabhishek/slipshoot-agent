function safeJson(value) {
	return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

const DEFAULT_PREFS = { left: { open: true, width: 260 }, right: { open: true, width: 380 }, inspectorTab: 'properties' };

export function renderHtml({ token, sdlcStages, toolAliases, harness = { label: 'VS Code GitHub Copilot', agentKeys: [], skillKeys: [] }, prefs = DEFAULT_PREFS }) {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent Builder</title>
<style>
:root { color-scheme: light dark; --bg:#f6f7f9; --panel:#fff; --ink:#1d2330; --muted:#5d6675; --line:#d9dde4; --accent:#3b5bdb; --err:#c92a2a; --warn:#a36a00; --ok:#2b8a3e; }
@media (prefers-color-scheme: dark) { :root { --bg:#14171c; --panel:#1c2027; --ink:#e7eaf0; --muted:#9aa3b2; --line:#2e3440; --accent:#7c9cff; --err:#ff8787; --warn:#ffd43b; --ok:#8ce99a; } }
* { box-sizing: border-box; }
html, body { height:100%; }
body { margin:0; font:14px/1.45 system-ui, sans-serif; background:var(--bg); color:var(--ink); display:flex; flex-direction:column; overflow:hidden; }
header { flex:none; display:flex; flex-wrap:wrap; gap:6px 10px; align-items:center; padding:8px 12px; border-bottom:1px solid var(--line); background:var(--panel); }
header h1 { font-size:16px; margin:0 6px 0 0; }
.pill { border:1px solid var(--line); border-radius:999px; padding:2px 10px; font-size:12px; color:var(--muted); white-space:nowrap; }
.pill.bad { color:var(--err); border-color:var(--err); }
.pill.good { color:var(--ok); border-color:var(--ok); }
.pill.warn { color:var(--warn); border-color:var(--warn); }
.pill.info { color:var(--accent); border-color:var(--accent); }
main.layout { flex:1; min-height:0; display:grid; grid-template-columns: 260px 8px minmax(0,1fr) 8px 380px; padding:8px; }
.side { display:flex; flex-direction:column; min-width:0; min-height:0; background:var(--panel); border:1px solid var(--line); border-radius:8px; overflow:hidden; }
.side-head { flex:none; display:flex; align-items:center; gap:6px; padding:6px 8px; border-bottom:1px solid var(--line); flex-wrap:wrap; }
.side-head h2 { margin:0; flex:1; }
.side-body { flex:1; overflow:auto; padding:10px; min-height:0; }
body.left-closed #leftPanel, body.left-closed #leftResizer, body.right-closed #rightPanel, body.right-closed #rightResizer { display:none; }
.resizer { cursor:col-resize; position:relative; touch-action:none; }
.resizer::after { content:''; position:absolute; top:8px; bottom:8px; left:3px; width:2px; border-radius:2px; background:transparent; }
.resizer:hover::after, .resizer.active::after { background:var(--line); }
.resizer:focus-visible { outline:none; }
.resizer:focus-visible::after { background:var(--accent); width:3px; }
#center { min-width:0; min-height:0; display:flex; flex-direction:column; }
#scrim { display:none; position:fixed; inset:0; z-index:25; background:rgb(0 0 0 / .35); }
@media (max-width: 860px) {
	main.layout { grid-template-columns: minmax(0,1fr) !important; padding:6px; }
	.resizer { display:none !important; }
	.side { position:fixed; top:var(--head-h, 52px); bottom:0; z-index:30; width:min(88vw, 380px); display:none !important; border-radius:0; box-shadow:0 0 24px rgb(0 0 0 / .3); }
	#leftPanel { left:0; } #rightPanel { right:0; }
	body.drawer-left #leftPanel, body.drawer-right #rightPanel { display:flex !important; }
	body.drawer-left #scrim, body.drawer-right #scrim { display:block; }
}
section.panel { background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:10px; overflow:auto; }
#editor { flex:1; min-height:0; }
h2 { font-size:13px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:12px 0 6px; }
h2:first-child { margin-top:0; }
h3 { font-size:13.5px; margin:14px 0 6px; }
label { display:block; font-weight:600; margin:8px 0 3px; }
.hint { font-weight:400; color:var(--muted); font-size:12px; }
input[type=text], input[type=search], textarea, select { width:100%; padding:6px 8px; border:1px solid var(--line); border-radius:6px; background:transparent; color:inherit; font:inherit; }
textarea { resize:vertical; }
textarea.body { min-height:260px; font-family: ui-monospace, Consolas, monospace; font-size:12.5px; }
button { font:inherit; border:1px solid var(--line); background:transparent; color:inherit; border-radius:6px; padding:5px 10px; cursor:pointer; }
button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
button.danger { color:var(--err); border-color:var(--err); }
button.icon { padding:2px 8px; }
button:disabled { opacity:.5; cursor:not-allowed; }
:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
ul.list { list-style:none; margin:0; padding:0; }
ul.list li button { width:100%; text-align:left; border:1px solid transparent; margin:1px 0; padding:5px 8px; }
ul.list li button[aria-current=true] { border-color:var(--accent); }
ul.list .meta { display:block; font-size:11.5px; color:var(--muted); }
.row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
fieldset { border:1px solid var(--line); border-radius:6px; margin:8px 0; padding:6px 8px; }
legend { font-weight:600; padding:0 4px; }
fieldset label { display:inline-flex; gap:4px; align-items:center; font-weight:400; margin:2px 10px 2px 0; }
pre.preview, pre.diff { white-space:pre-wrap; word-break:break-word; font-size:12px; border:1px solid var(--line); border-radius:6px; padding:8px; max-height:55vh; overflow:auto; margin:4px 0; }
pre.diff span { display:block; min-height:1.3em; }
pre.diff .add { background:color-mix(in srgb, var(--ok) 16%, transparent); }
pre.diff .del { background:color-mix(in srgb, var(--err) 14%, transparent); text-decoration:line-through; text-decoration-color:color-mix(in srgb, var(--err) 50%, transparent); }
pre.diff .skip { color:var(--muted); font-style:italic; }
.md { border:1px solid var(--line); border-radius:6px; padding:4px 12px; max-height:55vh; overflow:auto; }
.md pre { white-space:pre-wrap; font-size:12px; background:color-mix(in srgb, var(--line) 35%, transparent); padding:6px; border-radius:4px; }
.md code { font-size:12px; }
table { border-collapse:collapse; width:100%; font-size:12.5px; }
td, th { border-bottom:1px solid var(--line); padding:3px 4px; text-align:left; vertical-align:top; }
td.n, th.n { text-align:right; font-variant-numeric: tabular-nums; white-space:nowrap; }
.tag { display:inline-block; font-size:11px; border:1px solid var(--line); border-radius:4px; padding:0 5px; margin:1px 2px 1px 0; }
.empty { color:var(--muted); }
.sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
.tabs { display:inline-flex; border:1px solid var(--line); border-radius:8px; overflow:hidden; }
.tabs button { border:0; border-radius:0; padding:5px 14px; }
.tabs button[aria-selected=true] { background:var(--accent); color:#fff; }
.itabs { display:flex; width:100%; border-bottom:1px solid var(--line); margin:4px -8px -6px; padding:0 4px; }
.itabs button { border:0; border-bottom:3px solid transparent; border-radius:0; padding:5px 9px; font-size:12.5px; color:var(--muted); }
.itabs button[aria-selected=true] { border-bottom-color:var(--accent); color:var(--ink); font-weight:600; }
.itabs .count { font-size:11px; margin-left:3px; }
details.sec { border:1px solid var(--line); border-radius:6px; margin:8px 0; }
details.sec > summary { padding:6px 10px; font-weight:600; cursor:pointer; }
details.sec > summary .hint { margin-left:6px; }
details.sec > .sec-body { padding:0 10px 10px; }
.dest { display:inline-block; font-size:11px; font-weight:500; border-radius:4px; padding:0 5px; margin-left:6px; border:1px solid; white-space:nowrap; vertical-align:1px; }
.dest.file { color:var(--ok); }
.dest.canvas { color:var(--accent); border-style:dashed; }
.dest.none { color:var(--muted); }
.diag { font-size:12.5px; margin:4px 0; padding:4px 8px; border-left:3px solid; border-radius:3px; }
.diag.e { color:var(--err); background:color-mix(in srgb, var(--err) 8%, transparent); }
.diag.w { color:var(--warn); background:color-mix(in srgb, var(--warn) 9%, transparent); }
.diag .fix { display:block; color:var(--ink); }
.diag button { font-size:12px; padding:1px 8px; margin-top:3px; }
.state { display:inline-block; font-size:12px; border-radius:999px; padding:1px 10px; border:1px solid; }
.state.unsaved { color:var(--warn); }
.state.draft { color:var(--accent); border-style:dashed; }
.state.synced { color:var(--ok); }
.callout { border:1px dashed var(--accent); border-radius:6px; padding:6px 10px; font-size:12.5px; margin:6px 0; }
dialog#syncDialog { width:min(920px, 94vw); max-height:90vh; border:1px solid var(--line); border-radius:10px; background:var(--panel); color:var(--ink); padding:0; }
dialog#syncDialog::backdrop { background:rgb(0 0 0 / .45); }
.dlg-head { padding:10px 16px; border-bottom:1px solid var(--line); }
.dlg-head h2 { margin:0; text-transform:none; letter-spacing:0; font-size:15px; color:var(--ink); }
.dlg-body { padding:8px 16px 12px; overflow:auto; max-height:calc(90vh - 120px); }
.dlg-foot { padding:10px 16px; border-top:1px solid var(--line); display:flex; gap:8px; justify-content:flex-end; }
#flowPanel { display:none; padding:0; flex:1; min-height:0; flex-direction:column; overflow:hidden; }
body.mode-flow #editor { display:none; }
body.mode-flow #flowPanel { display:flex; }
.palette { display:none; }
body.mode-flow .palette { display:block; }
.chip { display:inline-flex; align-items:center; gap:6px; border:1px dashed var(--accent); border-radius:8px; padding:6px 10px; margin:2px 4px 2px 0; cursor:grab; background:transparent; }
.toolbar { flex:none; display:flex; gap:6px; align-items:center; padding:6px 8px; border-bottom:1px solid var(--line); flex-wrap:wrap; }
.toolbar .sep { width:1px; align-self:stretch; background:var(--line); margin:0 2px; }
.legend { display:inline-flex; gap:4px 12px; font-size:12px; color:var(--muted); margin-left:auto; flex-wrap:wrap; }
.legend span { display:inline-flex; align-items:center; gap:4px; }
#viewport { position:relative; flex:1; min-height:220px; overflow:hidden; cursor:grab; background-image: radial-gradient(var(--line) 1px, transparent 1px); background-size:20px 20px; touch-action:none; }
#viewport.panning { cursor:grabbing; }
#viewport:focus-visible { outline:2px solid var(--accent); outline-offset:-3px; }
.board { position:absolute; left:0; top:0; transform-origin:0 0; }
.board svg { position:absolute; left:0; top:0; overflow:visible; }
.edge { fill:none; stroke-width:2; }
.edge.subagent { stroke:var(--accent); }
.edge.skill { stroke:var(--ok); stroke-width:1.6; }
.edge.added { stroke-dasharray:8 5; }
.edge.removed { stroke:var(--err); stroke-dasharray:2 5; stroke-linecap:round; }
.edge-hit { fill:none; stroke:transparent; stroke-width:14; cursor:pointer; pointer-events:stroke; }
.edge-hit:focus { outline:none; }
.edge-hit:hover + .edge, .edge-hit:focus-visible + .edge, .edge.sel { stroke-width:4; }
.edge-hit:focus-visible + .edge { filter:drop-shadow(0 0 2px var(--accent)); }
.edge-label { font-size:11px; paint-order:stroke; stroke:var(--bg); stroke-width:4px; stroke-linejoin:round; pointer-events:none; }
.edge-label.subagent { fill:var(--accent); }
.edge-label.skill { fill:var(--ok); }
.edge-label.removed { fill:var(--err); }
.board.far .edge-label { display:none; }
.temp-edge { pointer-events:none; fill:none; stroke:var(--accent); stroke-width:2; stroke-dasharray:4 3; }
.node { position:absolute; width:220px; background:var(--panel); border:1.5px solid var(--line); border-left:5px solid var(--accent); border-radius:8px; padding:7px 10px; cursor:grab; user-select:none; box-shadow:0 1px 3px rgb(0 0 0 / .12); touch-action:none; }
.node.kind-skill { border-left-color:var(--ok); border-radius:8px 18px 18px 8px; }
.node.status-new { border-style:dashed; }
.node.status-edited { box-shadow:0 0 0 2px var(--warn); }
.node[aria-pressed=true] { outline:2px solid var(--accent); outline-offset:2px; }
.node:focus-visible { outline:3px solid var(--accent); outline-offset:3px; }
.node.dragging { cursor:grabbing; opacity:.9; z-index:3; }
.node.drop-target { box-shadow:0 0 0 3px var(--accent); }
.node .k { font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); }
.node .nm { font-weight:600; overflow-wrap:anywhere; }
.node .mt { font-size:11.5px; color:var(--muted); overflow-wrap:anywhere; }
.node .badge { font-size:10.5px; border-radius:4px; padding:0 5px; margin-left:4px; border:1px solid currentColor; }
.node .badge.e { color:var(--err); } .node .badge.p { color:var(--warn); }
.port { position:absolute; right:-11px; top:50%; transform:translateY(-50%); width:20px; height:20px; border-radius:50%; padding:0; background:var(--accent); border:2px solid var(--panel); color:#fff; font-size:13px; line-height:14px; cursor:crosshair; }
.inport { position:absolute; left:-7px; top:50%; transform:translateY(-50%); width:10px; height:10px; border-radius:50%; background:var(--muted); }
.popover { position:absolute; z-index:6; width:280px; background:var(--panel); border:1px solid var(--accent); border-radius:8px; padding:10px; box-shadow:0 4px 16px rgb(0 0 0 / .25); cursor:auto; }
.links li { display:flex; justify-content:space-between; gap:6px; align-items:center; padding:2px 0; }
#minimap { position:absolute; right:10px; bottom:10px; width:180px; height:120px; background:var(--panel); border:1px solid var(--line); border-radius:6px; cursor:pointer; box-shadow:0 1px 4px rgb(0 0 0 / .15); }
body.no-minimap #minimap { display:none; }
#minimap .mm-agent { fill:var(--accent); opacity:.75; }
#minimap .mm-skill { fill:var(--ok); opacity:.75; }
#minimap .mm-edge { stroke:var(--muted); stroke-width:.8; }
#minimap .mm-view { fill:color-mix(in srgb, var(--accent) 10%, transparent); stroke:var(--ink); stroke-width:1.2; }
</style>
</head>
<body>
<header>
	<h1>Agent Builder</h1>
	<button type="button" class="icon" data-toggle-panel="left" aria-controls="leftPanel" aria-expanded="true" title="Show or hide the library panel">☰ Library</button>
	<div class="tabs" role="tablist" aria-label="View">
		<button type="button" role="tab" id="tabEditor" aria-selected="true" aria-controls="editor">Editor</button>
		<button type="button" role="tab" id="tabFlow" aria-selected="false" aria-controls="flowPanel" tabindex="-1">Flow</button>
	</div>
	<span class="pill info" id="exportTarget"></span>
	<span class="pill" id="counts">Loading…</span>
	<span class="pill" id="tokens" title="Estimated at about 4 characters per token"></span>
	<span class="pill" id="roster"></span>
	<button type="button" id="syncRoster">Review AGENTS.md roster…</button>
	<span role="status" aria-live="polite" id="status" class="hint"></span>
	<button type="button" class="icon" data-toggle-panel="right" aria-controls="rightPanel" aria-expanded="true" style="margin-left:auto" title="Show or hide the details panel">Details ☰</button>
</header>
<main class="layout" id="layout">
	<aside class="side" id="leftPanel" aria-label="Library">
		<div class="side-head"><h2>Library</h2><button type="button" class="icon" data-toggle-panel="left" aria-controls="leftPanel" aria-expanded="true" aria-label="Collapse library panel" title="Collapse">⟨</button></div>
		<div class="side-body">
		<div class="palette">
			<h2>Drag onto the board</h2>
			<button type="button" class="chip" draggable="true" data-new="agent" title="Drag onto the board, or press Enter">＋ New agent</button>
			<button type="button" class="chip" draggable="true" data-new="skill" title="Drag onto the board, or press Enter">＋ New skill</button>
			<p class="hint">Drag the <strong>●</strong> on an agent onto another agent (delegation, Canvas only) or a skill (written as <code>skills:</code>). Changes become drafts you review and sync.</p>
		</div>
		<h2>Create from description</h2>
		<form id="createForm">
			<label for="newKind">Type</label>
			<select id="newKind"><option value="agent">Agent</option><option value="skill">Skill</option></select>
			<label for="newDescription">Description <span class="hint">what it does and when to use it</span></label>
			<textarea id="newDescription" rows="4" required></textarea>
			<div class="row" style="margin-top:6px"><button class="primary" type="submit">Create draft</button></div>
		</form>
		<h2>Find</h2>
		<label class="sr" for="search">Search</label>
		<input type="search" id="search" placeholder="Search name or description">
		<label for="sdlcFilter">AI SDLC stage</label>
		<select id="sdlcFilter"></select>
		<h2>Drafts</h2><ul class="list" id="draftList"></ul>
		<h2>Agents</h2><ul class="list" id="agentList"></ul>
		<h2>Skills</h2><ul class="list" id="skillList"></ul>
		</div>
	</aside>
	<div class="resizer" id="leftResizer" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="leftPanel" aria-label="Resize library panel (arrow keys; Enter collapses)" aria-valuemin="180" aria-valuemax="520" aria-valuenow="260"></div>
	<div id="center">
		<section class="panel" aria-label="Editor" id="editor" role="tabpanel" aria-labelledby="tabEditor"><p class="empty">Create a draft or pick an item.</p></section>
		<section class="panel" aria-label="Flow board" id="flowPanel" role="tabpanel" aria-labelledby="tabFlow">
			<div class="toolbar" role="toolbar" aria-label="Board view">
				<button type="button" id="zoomOut" aria-label="Zoom out" title="Zoom out (−)">−</button>
				<span id="zoomLabel" aria-live="polite" style="min-width:3.2em;text-align:center">100%</span>
				<button type="button" id="zoomIn" aria-label="Zoom in" title="Zoom in (+)">＋</button>
				<button type="button" id="zoomReset" title="Actual size (0)">100%</button>
				<button type="button" id="fitView" title="Fit all boxes in view (F)">Fit to screen</button>
				<span class="sep" aria-hidden="true"></span>
				<button type="button" id="autoLayout" title="Arrange by delegation depth; skills on the right. Saves positions.">Auto-layout</button>
				<button type="button" id="toggleMinimap" aria-pressed="true">Minimap</button>
				<span class="legend">
					<span><svg width="36" height="12" aria-hidden="true"><line x1="2" y1="6" x2="26" y2="6" class="edge subagent"/><path d="M25 1L34 6L25 11z" style="fill:var(--accent)"/></svg>delegates to · Canvas only, not enforced by Copilot</span>
					<span><svg width="36" height="12" aria-hidden="true"><line x1="2" y1="6" x2="28" y2="6" class="edge skill"/><circle cx="30" cy="6" r="4" style="fill:var(--ok)"/></svg>loads skill · written as <code>skills:</code></span>
					<span><svg width="30" height="12" aria-hidden="true"><line x1="2" y1="6" x2="28" y2="6" class="edge added" style="stroke:var(--muted)"/></svg>pending (draft)</span>
					<span><svg width="30" height="12" aria-hidden="true"><line x1="2" y1="6" x2="28" y2="6" class="edge removed"/></svg>removing (draft)</span>
				</span>
			</div>
			<div id="viewport" tabindex="0" aria-label="Flow board. Drag the background or use arrow keys to pan, plus and minus to zoom, F to fit, Escape to clear the selection. Tab moves between boxes and links.">
				<div id="board" class="board">
					<svg id="edges" role="group" aria-label="Links" width="1" height="1">
						<defs>
							<marker id="arrowA" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" style="fill:var(--accent)"/></marker>
							<marker id="arrowR" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" style="fill:var(--err)"/></marker>
							<marker id="dotS" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7"><circle cx="5" cy="5" r="4" style="fill:var(--ok)"/></marker>
							<marker id="dotR" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7"><circle cx="5" cy="5" r="4" style="fill:var(--err)"/></marker>
						</defs>
						<g id="edgeLayer"></g>
						<path id="tempEdge" class="temp-edge" d="" />
					</svg>
					<div id="nodeLayer"></div>
					<form id="dropForm" class="popover" hidden>
						<label for="dropKind">Type</label>
						<select id="dropKind"><option value="agent">Agent</option><option value="skill">Skill</option></select>
						<label for="dropDescription">Description <span class="hint">what it does and when to use it</span></label>
						<textarea id="dropDescription" rows="3" required></textarea>
						<div class="row" style="margin-top:6px"><button class="primary" type="submit">Create draft</button><button type="button" id="dropCancel">Cancel</button></div>
					</form>
				</div>
				<svg id="minimap" role="img" aria-label="Minimap of the board. Click or drag to move the view." viewBox="0 0 180 120"></svg>
			</div>
		</section>
	</div>
	<div class="resizer" id="rightResizer" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="rightPanel" aria-label="Resize details panel (arrow keys; Enter collapses)" aria-valuemin="280" aria-valuemax="720" aria-valuenow="380"></div>
	<aside class="side" id="rightPanel" aria-label="Details">
		<div class="side-head">
			<h2>Details</h2>
			<button type="button" class="icon" data-toggle-panel="right" aria-controls="rightPanel" aria-expanded="true" aria-label="Collapse details panel" title="Collapse">⟩</button>
			<div class="itabs" role="tablist" aria-label="Details" id="itabs">
				<button type="button" role="tab" id="itab-properties" data-tab="properties" aria-controls="review">Properties</button>
				<button type="button" role="tab" id="itab-preview" data-tab="preview" aria-controls="review">Preview</button>
				<button type="button" role="tab" id="itab-checks" data-tab="checks" aria-controls="review">Checks<span class="count" id="checkCount"></span></button>
				<button type="button" role="tab" id="itab-tokens" data-tab="tokens" aria-controls="review">Tokens</button>
			</div>
		</div>
		<div class="side-body" id="review" role="tabpanel" tabindex="0"></div>
	</aside>
</main>
<div id="scrim"></div>
<dialog id="syncDialog" aria-labelledby="syncTitle">
	<div class="dlg-head"><h2 id="syncTitle">Review changes</h2></div>
	<div class="dlg-body" id="syncBody"></div>
	<div class="dlg-foot"><button type="button" id="syncCancel">Cancel</button><button type="button" class="primary" id="syncConfirm">Write files</button></div>
</dialog>
<datalist id="modelOptions"></datalist>
<script>
const TOKEN = ${safeJson(token)};
const STAGES = ${safeJson(sdlcStages)};
const TOOLS = ${safeJson(toolAliases)};
const HARNESS = ${safeJson(harness)};
const prefs = ${safeJson(prefs)};
const BT = String.fromCharCode(96);
let state = null;
let selection = null; // { type: 'draft'|'agent'|'skill', key }
let dirty = false;
const closedSections = new Set();
let previewMode = 'rendered';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const stageLabel = id => STAGES.find(s => s.id === id)?.label ?? id;
const say = text => { $('status').textContent = text; };
const plural = (n, word, many = word + 's') => n + ' ' + (n === 1 ? word : many);

async function api(method, url, body) {
	const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Builder-Token': TOKEN }, body: body === undefined ? undefined : JSON.stringify(body) });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || res.statusText);
	return data;
}

// ---------- Panels: collapse, resize, drawers on narrow windows ----------
const PANEL_LIMITS = { left: [180, 520], right: [280, 720] };
const narrowQuery = matchMedia('(max-width: 860px)');
const isNarrow = () => narrowQuery.matches;
let prefsTimer = null;

function savePrefs() {
	clearTimeout(prefsTimer);
	prefsTimer = setTimeout(() => api('PUT', '/api/prefs', prefs).catch(() => {}), 300);
}

function applyPanels() {
	const cols = [];
	if (prefs.left.open) cols.push(prefs.left.width + 'px', '8px');
	cols.push('minmax(0,1fr)');
	if (prefs.right.open) cols.push('8px', prefs.right.width + 'px');
	$('layout').style.gridTemplateColumns = cols.join(' ');
	for (const side of ['left', 'right']) {
		document.body.classList.toggle(side + '-closed', !prefs[side].open);
		const open = isNarrow() ? document.body.classList.contains('drawer-' + side) : prefs[side].open;
		document.querySelectorAll('[data-toggle-panel="' + side + '"]').forEach(btn => btn.setAttribute('aria-expanded', String(open)));
		$(side + 'Resizer').setAttribute('aria-valuenow', String(prefs[side].width));
	}
	document.documentElement.style.setProperty('--head-h', document.querySelector('header').offsetHeight + 'px');
	if (mode === 'flow') requestAnimationFrame(applyView);
}

function closeDrawers() {
	document.body.classList.remove('drawer-left', 'drawer-right');
	applyPanels();
}

function togglePanel(side, force) {
	if (isNarrow()) {
		const open = force ?? !document.body.classList.contains('drawer-' + side);
		document.body.classList.remove('drawer-left', 'drawer-right');
		if (open) document.body.classList.add('drawer-' + side);
		applyPanels();
		if (open) $(side + 'Panel').querySelector('.side-body button, .side-body input, .side-body select, .side-body textarea, [role=tab]')?.focus();
		return;
	}
	prefs[side].open = force ?? !prefs[side].open;
	applyPanels();
	savePrefs();
	if (!prefs[side].open) document.querySelector('header [data-toggle-panel="' + side + '"]').focus();
}

function setWidth(side, width) {
	const [min, max] = PANEL_LIMITS[side];
	prefs[side].width = Math.round(Math.min(max, Math.max(min, width)));
	applyPanels();
}

document.querySelectorAll('[data-toggle-panel]').forEach(btn => btn.addEventListener('click', () => togglePanel(btn.dataset.togglePanel)));
$('scrim').addEventListener('click', closeDrawers);
narrowQuery.addEventListener('change', closeDrawers);
for (const side of ['left', 'right']) {
	const sep = $(side + 'Resizer');
	sep.addEventListener('pointerdown', event => {
		if (event.button !== 0) return;
		event.preventDefault();
		sep.setPointerCapture(event.pointerId);
		sep.classList.add('active');
		const startX = event.clientX;
		const startW = prefs[side].width;
		const move = e => setWidth(side, side === 'left' ? startW + e.clientX - startX : startW - (e.clientX - startX));
		const up = () => {
			sep.classList.remove('active');
			sep.removeEventListener('pointermove', move);
			sep.removeEventListener('pointerup', up);
			sep.removeEventListener('pointercancel', up);
			savePrefs();
		};
		sep.addEventListener('pointermove', move);
		sep.addEventListener('pointerup', up);
		sep.addEventListener('pointercancel', up);
	});
	sep.addEventListener('keydown', event => {
		const grow = side === 'left' ? 1 : -1;
		const step = event.shiftKey ? 64 : 16;
		if (event.key === 'ArrowLeft') setWidth(side, prefs[side].width - step * grow);
		else if (event.key === 'ArrowRight') setWidth(side, prefs[side].width + step * grow);
		else if (event.key === 'Home') setWidth(side, PANEL_LIMITS[side][0]);
		else if (event.key === 'End') setWidth(side, PANEL_LIMITS[side][1]);
		else if (event.key === 'Enter') { event.preventDefault(); togglePanel(side, false); return; }
		else return;
		event.preventDefault();
		savePrefs();
	});
}
function setupTabKeys(list, activate) {
	list.addEventListener('keydown', event => {
		const tabs = [...list.querySelectorAll('[role=tab]')];
		const index = tabs.indexOf(document.activeElement);
		if (index === -1) return;
		const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		const tab = tabs[(next + tabs.length) % tabs.length];
		tab.focus();
		activate(tab);
	});
}

// ---------- Shared helpers ----------
function matches(item) {
	const q = $('search').value.trim().toLowerCase();
	const stage = $('sdlcFilter').value;
	const f = item.fields;
	if (stage && !f.sdlc.includes(stage)) return false;
	return !q || f.name.toLowerCase().includes(q) || f.description.toLowerCase().includes(q);
}

const isDraftItem = item => Boolean(item && item.previewHash !== undefined);

function syncState(item) {
	if (!item) return null;
	if (isDraftItem(item)) {
		if (dirty && mode === 'editor' && selection?.type === 'draft' && selection.key === item.id) {
			return { cls: 'unsaved', text: 'Unsaved edits', hint: 'Save the draft to re-run checks, then review and sync.' };
		}
		const pending = item.fileState !== 'unchanged' || item.canvasChanges;
		if (!pending) return { cls: 'draft', text: 'Saved draft · matches files', hint: 'This draft has no file or Canvas change yet.' };
		return { cls: 'draft', text: (item.sourcePath ? 'Saved draft' : 'New draft') + ' · not synced', hint: 'Saved privately. Review the diff and sync to write ' + item.targetPath + '.' };
	}
	return { cls: 'synced', text: 'Synced', hint: item.relPath + ' is the source of truth. Edit as a draft to change it.' };
}

function statePill(item) {
	const s = syncState(item);
	return s ? '<span class="state ' + s.cls + '" title="' + esc(s.hint) + '">' + esc(s.text) + '</span>' : '';
}

function listButton(type, key, title, meta) {
	const isCurrent = selection && selection.type === type && selection.key === key;
	return '<li><button type="button" data-select="' + esc(type) + '" data-key="' + esc(key) + '" aria-current="' + Boolean(isCurrent) + '">' + esc(title) + '<span class="meta">' + meta + '</span></button></li>';
}

function itemMeta(item) {
	const f = item.fields;
	const flags = [];
	if (item.validation.errors.length) flags.push('<span style="color:var(--err)">' + plural(item.validation.errors.length, 'error') + '</span>');
	if (item.validation.warnings.length) flags.push('<span style="color:var(--warn)">' + plural(item.validation.warnings.length, 'warning') + '</span>');
	if (!f.userInvocable) flags.push('hidden');
	if (f.model.length) flags.push(esc(f.model[0]));
	return (f.sdlc.map(s => '<span class="tag">' + esc(stageLabel(s)) + '</span>').join('') || '<span class="tag">untagged</span>') + ' ' + flags.join(' · ');
}

function renderLists() {
	$('draftList').innerHTML = state.drafts.map(d => listButton('draft', d.id, d.fields.name + (d.sourcePath ? ' (edit)' : ' (new ' + d.kind + ')'),
		(d.validation.errors.length ? '<span style="color:var(--err)">' + plural(d.validation.errors.length, 'error') + '</span>' : esc(syncState(d).text)))).join('') || '<li class="empty">No drafts.</li>';
	const agents = state.agents.filter(matches);
	const skills = state.skills.filter(matches);
	$('agentList').innerHTML = agents.map(a => listButton('agent', a.fields.name, a.fields.name, itemMeta(a))).join('') || '<li class="empty">None.</li>';
	$('skillList').innerHTML = skills.map(s => listButton('skill', s.fields.name, s.fields.name, itemMeta(s))).join('') || '<li class="empty">None.</li>';
}

function renderHeader() {
	$('exportTarget').textContent = 'Export: ' + HARNESS.label;
	$('exportTarget').title = 'Agents: .github/agents/<name>.agent.md. Skills: .github/skills/<name>/SKILL.md. Only frontmatter keys and tool names this harness supports are written; delegation links stay Canvas metadata.';
	$('counts').textContent = state.agents.length + ' agents · ' + state.skills.length + ' skills · ' + state.drafts.length + ' drafts';
	const e = state.estimates;
	$('tokens').textContent = '≈' + e.base.total.toLocaleString() + ' base tokens · ≈' + e.harnessTotal.toLocaleString() + ' whole harness (estimates)';
	const r = $('roster');
	r.textContent = state.roster.inSync ? 'AGENTS.md roster in sync' : (state.roster.present ? 'AGENTS.md roster out of date' : 'AGENTS.md roster missing');
	r.className = 'pill ' + (state.roster.inSync ? 'good' : 'bad');
	$('modelOptions').innerHTML = state.models.map(m => '<option value="' + esc(m.id) + '">' + esc(m.label) + '</option>').join('');
}

function current() {
	if (!selection) return null;
	if (selection.type === 'draft') return state.drafts.find(d => d.id === selection.key) ?? null;
	return (selection.type === 'agent' ? state.agents : state.skills).find(i => i.fields.name === selection.key) ?? null;
}

function checkboxes(name, options, selected, labelOf) {
	return options.map(o => '<label><input type="checkbox" name="' + name + '" value="' + esc(o) + '"' + (selected.includes(o) ? ' checked' : '') + '> ' + esc(labelOf ? labelOf(o) : o) + '</label>').join('');
}

const toFile = keys => '<span class="dest file" title="Written to the generated file">→ file: ' + keys.map(k => esc(k)).join(', ') + '</span>';
const canvasOnly = (note = 'Canvas only') => '<span class="dest canvas" title="Stored in Canvas metadata (flow-layout.json), not written as frontmatter">' + esc(note) + '</span>';
const omitted = note => '<span class="dest none">' + esc(note) + '</span>';
const diagsFor = (item, field) => (item.validation.diagnostics || []).filter(d => d.field === field);

function diagHtml(list, { goto } = {}) {
	return list.map(d => '<div class="diag ' + (d.severity === 'error' ? 'e' : 'w') + '"><strong>' + (d.severity === 'error' ? 'Error' : 'Warning') + ':</strong> ' + esc(d.message) +
		(d.fix ? '<span class="fix">Suggested fix: ' + esc(d.fix) + '</span>' : '') +
		(goto ? '<button type="button" data-goto="' + esc(d.field) + '">Show field</button>' : '') + '</div>').join('');
}

const fieldDiag = (item, field) => '<div id="diag-' + field + '" aria-live="polite">' + diagHtml(diagsFor(item, field)) + '</div>';

function section(id, title, fields, item, inner) {
	const hasError = fields.some(field => diagsFor(item, field).some(d => d.severity === 'error'));
	const count = fields.reduce((sum, field) => sum + diagsFor(item, field).length, 0);
	const open = hasError || !closedSections.has(id);
	return '<details class="sec" data-sec="' + id + '"' + (open ? ' open' : '') + '><summary>' + esc(title) + (count ? '<span class="hint">' + plural(count, 'issue') + '</span>' : '') + '</summary><div class="sec-body">' + inner + '</div></details>';
}

// ---------- Editor ----------
function renderEditor() {
	const item = current();
	const el = $('editor');
	if (!item) {
		el.innerHTML = '<p class="empty">Create a draft or pick an item.</p><p class="hint">Files are generated for <strong>' + esc(HARNESS.label) + '</strong>: one <code>.agent.md</code> per agent in <code>.github/agents/</code> and one <code>SKILL.md</code> per skill in <code>.github/skills/&lt;name&gt;/</code>.</p>';
		return;
	}
	const f = item.fields;
	if (selection.type !== 'draft') {
		el.innerHTML = '<div class="row"><h2 style="margin:0">' + esc(item.kind) + '</h2>' + statePill(item) + '</div>' +
			'<p><strong>' + esc(f.name) + '</strong> <code class="hint">' + esc(item.relPath) + '</code></p><p>' + esc(f.description) + '</p>' +
			diagHtml(item.validation.diagnostics || []) +
			(item.complex ? '<p class="hint">This file has frontmatter the builder cannot rewrite safely. Edit it by hand.</p>' : '<div class="row"><button type="button" class="primary" id="editItem">Edit as draft</button><span class="hint">Edits stay in a private draft until you review the diff and sync.</span></div>') +
			'<p class="hint">See <em>Properties</em> for where each field is written, and <em>Preview</em> for the file.</p>';
		const btn = $('editItem');
		if (btn) btn.onclick = () => run(async () => {
			const draft = await api('POST', '/api/items/edit', { kind: item.kind, name: f.name });
			selection = { type: 'draft', key: draft.id };
			dirty = false;
			return 'Opened ' + f.name + ' as a draft.';
		});
		return;
	}
	const isAgent = item.kind === 'agent';
	const skillNames = [...new Set([...state.skills.map(s => s.fields.name), ...f.skills])];
	let html = '<div class="row"><h2 style="margin:0">' + (item.sourcePath ? 'Editing ' + esc(item.targetPath) : 'New ' + esc(item.kind) + ' → ' + esc(item.targetPath)) + '</h2>' + statePill(item) + '</div>';
	html += '<form id="draftForm" novalidate>' + fieldDiag(item, 'frontmatter');
	html += section('basics', 'Basics', ['name', 'description'], item,
		'<label for="fName">Name ' + toFile(['name']) + ' <span class="hint">lowercase-with-hyphens; also the file name' + (item.sourcePath ? '; fixed when editing' : '') + '</span></label>' +
		'<input type="text" id="fName" value="' + esc(f.name) + '"' + (item.sourcePath ? ' readonly' : '') + ' required aria-describedby="diag-name">' + fieldDiag(item, 'name') +
		'<label for="fDescription">Description ' + toFile(['description']) + ' <span class="hint">what it does, then "Use when …"; Copilot uses it to pick and delegate</span></label>' +
		'<textarea id="fDescription" rows="3" aria-describedby="diag-description">' + esc(f.description) + '</textarea>' + fieldDiag(item, 'description'));
	if (isAgent) {
		html += section('tools', 'Model & tools', ['model', 'tools'], item,
			'<label for="fModel">Model ' + toFile(['model']) + ' <span class="hint">pick or type an id; comma-separate fallbacks; empty = default (omitted)</span></label>' +
			'<input type="text" id="fModel" list="modelOptions" value="' + esc(f.model.join(', ')) + '" aria-describedby="diag-model">' + fieldDiag(item, 'model') +
			'<fieldset aria-describedby="diag-tools"><legend>Tools ' + toFile(['tools']) + '</legend><label><input type="checkbox" id="fAllTools"' + (f.tools === null ? ' checked' : '') + '> All tools (omit <code>tools</code>)</label><br>' +
			checkboxes('tool', [...new Set([...TOOLS, ...(f.tools ?? [])])], f.tools ?? []) +
			'<p class="hint" style="margin:4px 0 0">Only ' + esc(HARNESS.label) + ' tool names are written. Compatible names are mapped (for example powershell → execute); MCP tools use server/tool.</p></fieldset>' + fieldDiag(item, 'tools'));
		html += section('skills', 'Skills & delegation', ['skills', 'agents'], item,
			'<fieldset aria-describedby="diag-skills"><legend>Skills loaded into this agent ' + toFile(['skills']) + '</legend>' + (skillNames.length ? checkboxes('skill', skillNames, f.skills) : '<span class="hint">No skills yet.</span>') + '</fieldset>' + fieldDiag(item, 'skills') +
			'<fieldset aria-describedby="diag-agents delegationNote"><legend>Delegates to ' + canvasOnly('Canvas only · not enforced') + '</legend>' + (subagentOptions(f).length ? checkboxes('subagent', subagentOptions(f), f.agents || []) : '<span class="hint">No other agents yet.</span>') +
			'<p class="hint" id="delegationNote" style="margin:4px 0 0">Saved in Canvas metadata (<code>flow-layout.json</code>) and written as a <em>Delegation</em> guidance section in the instructions. ' + esc(HARNESS.label) + ' has no <code>agents:</code> field, so it cannot enforce which agents are called. Ticking one adds the <code>agent</code> tool.</p></fieldset>' + fieldDiag(item, 'agents'));
	}
	html += section('invocation', 'Invocation', ['invocation'], item,
		'<fieldset aria-describedby="diag-invocation"><legend>Who can run it</legend>' +
		'<label><input type="checkbox" id="fUser"' + (f.userInvocable ? ' checked' : '') + '> ' + (isAgent ? 'Show in the agent picker' : 'Show in the / slash menu') + ' ' + toFile(['user-invocable']) + '</label><br>' +
		'<label><input type="checkbox" id="fModelInv"' + (f.modelInvocable ? ' checked' : '') + '> ' + (isAgent ? 'Other agents can call it as a subagent' : 'Copilot can auto-load it') + ' ' + toFile(['disable-model-invocation']) + '</label>' +
		(isAgent ? '<p class="hint" style="margin:4px 0 0">Specialist only used through delegation? Untick the picker option (<code>user-invocable: false</code>) and keep other agents able to call it.</p>' : '') + '</fieldset>' + fieldDiag(item, 'invocation'));
	html += section('sdlc', 'AI SDLC stages', ['sdlc'], item,
		'<fieldset aria-describedby="diag-sdlc"><legend>Stages ' + toFile(['metadata.sdlc-stages']) + '</legend>' + checkboxes('sdlc', STAGES.map(s => s.id), f.sdlc, stageLabel) +
		'<p class="hint" style="margin:4px 0 0">Written as metadata; VS Code ignores it at runtime. It drives the AGENTS.md roster column and the stage filter.</p></fieldset>' + fieldDiag(item, 'sdlc'));
	html += section('body', 'Instructions', ['body'], item,
		'<label for="fBody">Markdown body ' + toFile(['body']) + (isAgent ? ' <span class="hint">a generated Delegation section is appended when it delegates</span>' : '') + '</label>' +
		'<textarea id="fBody" class="body" aria-describedby="diag-body">' + esc(f.body) + '</textarea>' + fieldDiag(item, 'body'));
	html += '<div class="row" style="margin-top:8px"><button type="submit">Save draft</button><button type="button" class="primary" id="approve">Review &amp; sync…</button><button type="button" class="danger" id="discard">Discard draft</button></div></form>';
	el.innerHTML = html;
	const form = $('draftForm');
	form.addEventListener('input', () => { if (!dirty) { dirty = true; renderInspector(); } });
	form.addEventListener('toggle', event => {
		const sec = event.target.dataset?.sec;
		if (sec) { if (event.target.open) closedSections.delete(sec); else closedSections.add(sec); }
	}, true);
	form.addEventListener('submit', event => { event.preventDefault(); run(() => saveDraft(item).then(() => 'Draft saved privately (not synced).')); });
	$('approve').onclick = () => reviewAndSync(item.id);
	$('discard').onclick = () => run(async () => {
		await api('DELETE', '/api/drafts/' + encodeURIComponent(item.id));
		selection = null;
		dirty = false;
		return 'Draft discarded.';
	});
}

function collect(item) {
	const checked = name => [...document.querySelectorAll('#draftForm input[name="' + name + '"]:checked')].map(i => i.value);
	const body = { name: $('fName').value, description: $('fDescription').value, body: $('fBody').value, userInvocable: $('fUser').checked, modelInvocable: $('fModelInv').checked, sdlc: checked('sdlc') };
	if (item.kind === 'agent') {
		body.model = $('fModel').value.split(',').map(s => s.trim()).filter(Boolean);
		body.tools = $('fAllTools').checked ? null : checked('tool');
		body.skills = checked('skill');
		body.agents = checked('subagent');
		if (body.agents.length && body.tools && !body.tools.some(t => t === 'agent' || t === '*')) body.tools.push('agent');
	}
	return body;
}

function subagentOptions(f) {
	return [...new Set([...state.agents.map(a => a.fields.name), ...(f.agents || [])])].filter(name => name !== f.name);
}

async function saveDraft(item) {
	await api('PUT', '/api/drafts/' + encodeURIComponent(item.id), collect(item));
	dirty = false;
}

const FIELD_TARGET = { name: 'fName', description: 'fDescription', model: 'fModel', tools: 'fAllTools', invocation: 'fUser', body: 'fBody' };
function goToField(field) {
	const t = focusTarget();
	if (!t?.item) return;
	if (!isDraftItem(t.item)) { say('Open the item as a draft (Edit as draft) to fix it.'); return; }
	if (mode !== 'editor' || selection?.key !== t.item.id) {
		selection = { type: 'draft', key: t.item.id };
		if (mode !== 'editor') setMode('editor'); else render();
	}
	const target = $(FIELD_TARGET[field] ?? '') ?? document.querySelector('#draftForm input[name="' + ({ skills: 'skill', agents: 'subagent', sdlc: 'sdlc' }[field] ?? '') + '"]') ?? $('diag-' + field);
	if (!target) return;
	const sec = target.closest('details');
	if (sec) sec.open = true;
	target.scrollIntoView({ block: 'center' });
	target.focus?.();
}

// ---------- Markdown preview (escapes first; small subset) ----------
function inline(text) {
	return text.split(BT).map((part, i) => i % 2 ? '<code>' + esc(part) + '</code>' : esc(part).split('**').map((p, j) => j % 2 ? '<strong>' + p + '</strong>' : p).join('')).join('');
}
function listMarker(line) {
	const t = line.trimStart();
	if (t.startsWith('- ') || t.startsWith('* ')) return { ordered: false, text: t.slice(2) };
	let i = 0;
	while (i < t.length && t[i] >= '0' && t[i] <= '9') i++;
	if (i > 0 && t.slice(i, i + 2) === '. ') return { ordered: true, text: t.slice(i + 2) };
	return null;
}
function markdown(text) {
	const lines = String(text).split(String.fromCharCode(10));
	let out = '';
	let i = 0;
	if (lines[0] === '---') {
		const end = lines.indexOf('---', 1);
		if (end > 0) { out += '<p class="hint">Frontmatter</p><pre>' + esc(lines.slice(0, end + 1).join(String.fromCharCode(10))) + '</pre>'; i = end + 1; }
	}
	let list = null;
	let para = [];
	const flush = () => {
		if (para.length) { out += '<p>' + inline(para.join(' ')) + '</p>'; para = []; }
		if (list) { out += '</' + list + '>'; list = null; }
	};
	for (; i < lines.length; i++) {
		const line = lines[i].replace(/\\r$/, '');
		if (line.startsWith(BT + BT + BT)) {
			flush();
			const code = [];
			for (i++; i < lines.length && !lines[i].startsWith(BT + BT + BT); i++) code.push(lines[i]);
			out += '<pre>' + esc(code.join(String.fromCharCode(10))) + '</pre>';
			continue;
		}
		if (line.startsWith('<!--')) continue;
		if (!line.trim()) { flush(); continue; }
		let level = 0;
		while (line[level] === '#') level++;
		if (level > 0 && level <= 6 && line[level] === ' ') { flush(); out += '<h' + Math.min(6, level + 2) + '>' + inline(line.slice(level + 1)) + '</h' + Math.min(6, level + 2) + '>'; continue; }
		const marker = listMarker(line);
		if (marker) {
			if (para.length) { out += '<p>' + inline(para.join(' ')) + '</p>'; para = []; }
			const tag = marker.ordered ? 'ol' : 'ul';
			if (list !== tag) { if (list) out += '</' + list + '>'; out += '<' + tag + '>'; list = tag; }
			out += '<li>' + inline(marker.text) + '</li>';
			continue;
		}
		if (line.startsWith('|')) { flush(); out += '<pre>' + esc(line) + '</pre>'; continue; }
		if (list) { out += '</' + list + '>'; list = null; }
		para.push(line.trim());
	}
	flush();
	return '<div class="md">' + out + '</div>';
}

function diffHtml(diff) {
	if (!diff || !diff.length) return '<p class="hint">Empty.</p>';
	const keep = new Array(diff.length).fill(false);
	diff.forEach((d, i) => { if (d.op !== ' ') for (let j = Math.max(0, i - 3); j <= Math.min(diff.length - 1, i + 3); j++) keep[j] = true; });
	let out = '';
	let skipped = 0;
	let adds = 0;
	let dels = 0;
	const skip = () => { if (skipped) out += '<span class="skip">… ' + plural(skipped, 'unchanged line') + '</span>'; skipped = 0; };
	diff.forEach((d, i) => {
		if (d.op === '+') adds++;
		if (d.op === '-') dels++;
		if (!keep[i]) { skipped++; return; }
		skip();
		out += '<span class="' + (d.op === '+' ? 'add' : d.op === '-' ? 'del' : 'ctx') + '">' + (d.op === '+' ? '+ ' : d.op === '-' ? '- ' : '  ') + esc(d.text) + '</span>';
	});
	skip();
	if (!adds && !dels) return '<p class="hint">No changes.</p>';
	return '<p class="hint">' + plural(adds, 'added line') + ', ' + plural(dels, 'removed line') + '. <span aria-hidden="true">+</span> added, <span aria-hidden="true">−</span> removed.</p><pre class="diff">' + out + '</pre>';
}

// ---------- Details panel (Properties / Preview / Checks / Tokens) ----------
function focusTarget() {
	if (mode === 'flow') {
		const n = flowSel ? nodeById(flowSel) : null;
		return n ? { item: itemFor(n), node: n } : null;
	}
	const item = current();
	return item ? { item, node: null } : null;
}

function propsTable(item) {
	const f = item.fields;
	const isAgent = item.kind === 'agent';
	const rows = [
		['Name', f.name, toFile(['name'])],
		['Description', f.description, toFile(['description'])],
	];
	if (isAgent) {
		rows.push(['Model', f.model.join(', ') || 'default', f.model.length ? toFile(['model']) : omitted('omitted · default model')]);
		rows.push(['Tools', f.tools === null ? 'all' : f.tools.join(', ') || 'none', f.tools === null ? omitted('omitted · all tools') : toFile(['tools'])]);
		rows.push(['Skills', f.skills.join(', ') || '-', f.skills.length ? toFile(['skills']) : omitted('omitted')]);
		rows.push(['Delegates to', (f.agents || []).join(', ') || '-', canvasOnly('Canvas only · not enforced') + ((f.agents || []).length ? ' <span class="hint">+ guidance in body</span>' : '')]);
	}
	rows.push([isAgent ? 'In agent picker' : 'In / menu', f.userInvocable ? 'yes' : 'no', toFile(['user-invocable'])]);
	rows.push([isAgent ? 'Callable by agents' : 'Auto-load', f.modelInvocable ? 'yes' : 'no', toFile(['disable-model-invocation'])]);
	rows.push(['AI SDLC', f.sdlc.map(stageLabel).join(', ') || 'untagged', f.sdlc.length ? toFile(['metadata.sdlc-stages']) + ' <span class="hint">ignored at runtime</span>' : omitted('omitted')]);
	rows.push(['Board position', '', canvasOnly()]);
	return '<table><tr><th>Field</th><th>Value</th><th>Goes to</th></tr>' + rows.map(r => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + r[2] + '</td></tr>').join('') + '</table>';
}

function inspectorProperties() {
	const t = focusTarget();
	if (mode === 'flow') return flowProperties(t);
	if (!t) {
		return '<p class="hint">Pick an agent or skill, or create a draft. Drafts are private until you review the diff and sync.</p>' +
			'<h2>Export target</h2><p>' + esc(HARNESS.label) + '</p><p class="hint">Agents: <code>.github/agents/&lt;name&gt;.agent.md</code>. Skills: <code>.github/skills/&lt;name&gt;/SKILL.md</code>. ' + esc(state.harness?.delegation ?? '') + '</p>';
	}
	const item = t.item;
	return '<div class="row">' + statePill(item) + '</div><p class="hint">' + esc(syncState(item).hint) + '</p>' +
		'<p>File: <code>' + esc(item.targetPath ?? item.relPath) + '</code></p>' + propsTable(item) +
		'<p class="hint"><span class="dest file">→ file</span> written to the generated file. <span class="dest canvas">Canvas only</span> kept in Canvas metadata and never written as frontmatter.</p>';
}

function inspectorPreview() {
	const t = focusTarget();
	if (!t?.item) return '<p class="empty">Select an agent or skill to preview its file.</p>';
	const item = t.item;
	const text = isDraftItem(item) ? item.preview : item.text;
	let html = '<div class="row"><span>' + (isDraftItem(item) ? 'Generated file' : 'File on disk') + ': <code>' + esc(item.targetPath ?? item.relPath) + '</code></span>' +
		'<span class="tabs" role="group" aria-label="Preview format" style="margin-left:auto"><button type="button" data-preview="rendered" aria-pressed="' + (previewMode === 'rendered') + '">Rendered</button><button type="button" data-preview="source" aria-pressed="' + (previewMode === 'source') + '">Source</button></span></div>';
	html += previewMode === 'rendered' ? markdown(text) : '<pre class="preview">' + esc(text) + '</pre>';
	if (isDraftItem(item)) html += '<h3>Changes vs. ' + (item.sourcePath ? 'file on disk' : 'nothing (new file)') + '</h3>' + diffHtml(item.diff);
	return html;
}

function inspectorChecks() {
	const t = focusTarget();
	if (!t?.item) {
		const all = [...state.agents, ...state.skills];
		const rows = all.filter(i => i.validation.diagnostics.length).map(i => '<li><button type="button" data-select="' + esc(i.kind) + '" data-key="' + esc(i.fields.name) + '">' + esc(i.fields.name) + '<span class="meta">' + plural(i.validation.errors.length, 'error') + ', ' + plural(i.validation.warnings.length, 'warning') + '</span></button></li>');
		return '<p class="hint">Checks run on every saved item and draft against the ' + esc(HARNESS.label) + ' contract.</p>' + (rows.length ? '<ul class="list">' + rows.join('') + '</ul>' : '<p style="color:var(--ok)">No problems found.</p>');
	}
	const item = t.item;
	const list = [...(item.validation.diagnostics || [])].sort((a, b) => (a.severity === 'error' ? 0 : 1) - (b.severity === 'error' ? 0 : 1));
	let html = list.length ? diagHtml(list, { goto: isDraftItem(item) }) : '<p style="color:var(--ok)">No problems found.</p>';
	if (!isDraftItem(item) && list.length) html += '<p class="hint">Saved files are checked as they are. Use <em>Edit as draft</em> to fix them; export problems (unsupported fields or tools) block sync until fixed.</p>';
	if (list.some(d => d.field === 'sdlc')) {
		html += '<div class="callout"><strong>About the AI SDLC warning.</strong> Each agent and skill should say where it fits in the AI SDLC (Plan, Design, Build, Test &amp; Evaluate, Deploy, Monitor &amp; Improve). ' +
			'The tag is written as <code>metadata.sdlc-stages</code>, shown in the AGENTS.md roster and used by the stage filter; Copilot ignores it at runtime. ' +
			'<br><strong>To resolve:</strong> ' + (isDraftItem(item) ? 'open <em>AI SDLC stages</em> in the editor' : 'choose <em>Edit as draft</em>, open <em>AI SDLC stages</em>') + ', tick at least one stage, save, then <em>Review &amp; sync</em>.</div>';
	}
	return html;
}

function estimateParts(item) {
	if (isDraftItem(item)) return { parts: item.estimate.parts, total: item.estimate.total };
	const e = state.estimates;
	const own = Math.ceil(item.text.length / 4);
	if (item.kind === 'skill') return { parts: [{ label: 'This skill file (loaded when used)', tokens: own }], total: own };
	const parts = [
		{ label: 'AGENTS.md (always loaded)', tokens: e.base.agentsMd },
		{ label: 'Auto-load skill descriptions (always loaded)', tokens: e.base.skillCatalog },
		{ label: 'This agent file', tokens: own },
		...item.fields.skills.map(name => ({ label: 'Skill ' + name + ' (SKILL.md, loaded with this agent)', tokens: Math.ceil((state.skills.find(s => s.fields.name === name)?.text.length ?? 0) / 4) })),
	];
	return { parts, total: parts.reduce((sum, p) => sum + p.tokens, 0) };
}

function inspectorTokens() {
	const e = state.estimates;
	const t = focusTarget();
	let html = '<p class="hint">All counts are <strong>estimates</strong> (' + esc(e.method) + '). They cover instructions loaded into context only, not the conversation, tool results or model output.</p>';
	if (t?.item) {
		const { parts, total } = estimateParts(t.item);
		html += '<h3>' + esc(t.item.fields.name) + ' · estimated context per run</h3><table><tr><th>Contributes</th><th class="n">≈ tokens</th></tr>' +
			parts.map(p => '<tr><td>' + esc(p.label) + '</td><td class="n">' + Number(p.tokens).toLocaleString() + '</td></tr>').join('') +
			'<tr><th>Estimated total</th><th class="n">≈' + Number(total).toLocaleString() + '</th></tr></table>';
	}
	html += '<h3>Whole harness (estimates)</h3><table><tr><th>Context</th><th class="n">Own</th><th class="n">Skills</th><th class="n">Per run</th></tr>' +
		'<tr><td>Base: AGENTS.md + auto-load skill list</td><td class="n">' + e.base.total.toLocaleString() + '</td><td></td><td></td></tr>' +
		e.agents.map(a => '<tr><td>' + esc(a.name) + '</td><td class="n">' + a.own.toLocaleString() + '</td><td class="n">' + a.skills.toLocaleString() + '</td><td class="n">≈' + a.total.toLocaleString() + '</td></tr>').join('') +
		'<tr><th>Whole harness</th><th></th><th></th><th class="n">≈' + e.harnessTotal.toLocaleString() + '</th></tr></table>';
	return html;
}

function renderInspector() {
	if (!state) return;
	const tab = prefs.inspectorTab;
	document.querySelectorAll('#itabs [role=tab]').forEach(btn => {
		const on = btn.dataset.tab === tab;
		btn.setAttribute('aria-selected', String(on));
		btn.tabIndex = on ? 0 : -1;
	});
	$('review').setAttribute('aria-labelledby', 'itab-' + tab);
	const t = focusTarget();
	const count = t?.item ? (t.item.validation.diagnostics || []).length : 0;
	$('checkCount').textContent = count ? '(' + count + ')' : '';
	const scroll = $('review').scrollTop;
	let html = state.flow.error ? '<div class="diag e"><strong>Error:</strong> Canvas model file: ' + esc(state.flow.error) + '</div>' : '';
	html += { properties: inspectorProperties, preview: inspectorPreview, checks: inspectorChecks, tokens: inspectorTokens }[tab]();
	$('review').innerHTML = html;
	$('review').scrollTop = scroll;
	if (mode === 'flow' && tab === 'properties') wireFlowProperties(t);
}

function setTab(tab) {
	prefs.inspectorTab = tab;
	savePrefs();
	renderInspector();
}
document.querySelectorAll('#itabs [role=tab]').forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.tab)));
setupTabKeys($('itabs'), tab => setTab(tab.dataset.tab));

// ---------- Review & sync dialog ----------
let syncPending = null;

async function reviewAndSync(draftId) {
	try {
		if (dirty && selection?.key === draftId) {
			say('Saving draft…');
			await saveDraft(current());
		}
		await refresh();
		const draft = state.drafts.find(d => d.id === draftId);
		if (!draft) return;
		if (draft.validation.errors.length) {
			say('Fix ' + plural(draft.validation.errors.length, 'error') + ' before syncing. See Checks.');
			setTab('checks');
			if (isNarrow()) togglePanel('right', true);
			return;
		}
		openSyncDialog(draft);
	} catch (error) {
		say('Error: ' + error.message);
	}
}

function nameList(list) {
	return list.length ? list.map(n => '<code>' + esc(n) + '</code>').join(', ') : '<em>none</em>';
}

function openSyncDialog(draft) {
	syncPending = { type: 'draft', id: draft.id, hash: draft.previewHash, kind: draft.kind, name: draft.fields.name, isNew: !draft.sourcePath };
	$('syncTitle').textContent = 'Review changes: ' + draft.fields.name;
	let html = '<p>Export target: <strong>' + esc(HARNESS.label) + '</strong>. Nothing is written until you choose <em>Write files</em>.</p>';
	html += '<h3><code>' + esc(draft.targetPath) + '</code> <span class="dest file">' + (draft.sourcePath ? 'updated file' : 'new file') + '</span></h3>';
	html += draft.fileState === 'unchanged' ? '<p class="hint">This file does not change.</p>' : diffHtml(draft.diff);
	if (draft.canvasChanges) {
		const c = draft.canvasChanges.delegations;
		html += '<h3>Canvas metadata <span class="dest canvas">Canvas only · not written as frontmatter</span></h3>' +
			'<p>Delegates to: ' + nameList(c.before) + ' → ' + nameList(c.after) + '</p>' +
			'<p class="hint">Saved in <code>.github/extensions/agent-builder/flow-layout.json</code>. The agent file gets a <em>Delegation</em> guidance section instead; ' + esc(HARNESS.label) + ' cannot enforce which agents are called.</p>';
		if (c.legacyFrontmatter.length) html += '<p class="hint">The unsupported <code>agents:</code> frontmatter (' + nameList(c.legacyFrontmatter) + ') is removed from the file; the list is kept in Canvas metadata.</p>';
	}
	html += '<h3>AGENTS.md roster</h3>' + (draft.rosterDiff ? diffHtml(draft.rosterDiff) : '<p class="hint">No roster change.</p>');
	if (draft.validation.warnings.length) html += '<h3>Warnings (sync still allowed)</h3>' + diagHtml(draft.validation.diagnostics.filter(d => d.severity !== 'error'));
	$('syncBody').innerHTML = html;
	$('syncConfirm').textContent = 'Write files';
	$('syncDialog').showModal();
	$('syncCancel').focus();
}

function openRosterDialog() {
	if (state.roster.inSync) { say('AGENTS.md roster already in sync.'); return; }
	syncPending = { type: 'roster' };
	$('syncTitle').textContent = 'Review AGENTS.md roster';
	$('syncBody').innerHTML = '<p>The roster section between the <code>harness-roster</code> markers is regenerated from the saved agents, skills and Canvas delegations.</p>' + diffHtml(state.roster.diff);
	$('syncConfirm').textContent = 'Update AGENTS.md';
	$('syncDialog').showModal();
	$('syncCancel').focus();
}

$('syncCancel').onclick = () => { $('syncDialog').close(); say('Nothing written.'); };
$('syncConfirm').onclick = () => {
	const pending = syncPending;
	$('syncDialog').close();
	if (!pending) return;
	run(async () => {
		if (pending.type === 'roster') {
			const result = await api('POST', '/api/roster/sync');
			return result.rosterChanged ? 'AGENTS.md roster updated.' : 'Roster already in sync.';
		}
		const result = await api('POST', '/api/drafts/' + encodeURIComponent(pending.id) + '/approve', { previewHash: pending.hash });
		selection = { type: pending.kind, key: pending.name };
		if (mode === 'flow') flowSel = pending.kind + ':' + pending.name;
		dirty = false;
		return 'Synced ' + result.written + (result.canvasChanged ? ', Canvas metadata' : '') + (result.rosterChanged ? ' and the AGENTS.md roster.' : '.');
	});
};

// ---------- Render ----------
function render({ keepEditor } = {}) {
	if (!state) return;
	if (selection && !current()) { selection = null; dirty = false; }
	renderHeader();
	renderLists();
	if (mode === 'flow') {
		if (flowSel && !nodeById(flowSel)) { flowSel = null; selEdge = null; }
		renderFlow();
	} else if (!keepEditor) {
		renderEditor();
	}
	renderInspector();
}

// ---------- Flow board ----------
let mode = 'editor';
let flowSel = null;
let selEdge = null;
let zoom = 1;
const pan = { x: 0, y: 0 };
let interaction = null;
let queuedState = null;
let dropPos = null;
let fitPending = true;
let mini = null;
const NODE_W = 220;
const GAP = 24;
const disp = new Map();

const nodeById = id => state.flow.nodes.find(n => n.id === id) ?? null;
const nodeEl = id => $('nodeLayer').querySelector('[data-node="' + CSS.escape(id) + '"]');
const kindLabel = kind => kind === 'agent' ? 'Agent' : 'Skill';

function setMode(next) {
	if (next === mode) return;
	if (next === 'flow' && dirty && !confirm('Discard unsaved changes in the editor?')) return;
	if (next === 'flow') dirty = false;
	mode = next;
	document.body.classList.toggle('mode-flow', mode === 'flow');
	$('tabEditor').setAttribute('aria-selected', String(mode === 'editor'));
	$('tabFlow').setAttribute('aria-selected', String(mode === 'flow'));
	$('tabEditor').tabIndex = mode === 'editor' ? 0 : -1;
	$('tabFlow').tabIndex = mode === 'flow' ? 0 : -1;
	render();
}

function toBoard(event) {
	const r = $('viewport').getBoundingClientRect();
	return { x: (event.clientX - r.left - pan.x) / zoom, y: (event.clientY - r.top - pan.y) / zoom };
}

function applyView() {
	if (!state) return;
	const board = $('board');
	board.style.transform = 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')';
	board.classList.toggle('far', zoom < 0.6);
	const vp = $('viewport');
	vp.style.backgroundSize = (20 * zoom) + 'px ' + (20 * zoom) + 'px';
	vp.style.backgroundPosition = pan.x + 'px ' + pan.y + 'px';
	$('zoomLabel').textContent = Math.round(zoom * 100) + '%';
	drawMinimap();
}

function zoomAt(next, cx, cy) {
	next = Math.min(2, Math.max(0.25, next));
	const wx = (cx - pan.x) / zoom;
	const wy = (cy - pan.y) / zoom;
	zoom = next;
	pan.x = cx - wx * zoom;
	pan.y = cy - wy * zoom;
	applyView();
}

function zoomBy(factor) {
	const vp = $('viewport');
	zoomAt(zoom * factor, vp.clientWidth / 2, vp.clientHeight / 2);
}

function bounds() {
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for (const n of state.flow.nodes) {
		const p = disp.get(n.id) ?? { x: n.x, y: n.y, h: 80 };
		minX = Math.min(minX, p.x - 10); minY = Math.min(minY, p.y);
		maxX = Math.max(maxX, p.x + NODE_W + 14); maxY = Math.max(maxY, p.y + p.h);
	}
	if (minX === Infinity) return { x: 0, y: 0, w: 400, h: 300 };
	return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function fitView() {
	const vp = $('viewport');
	if (!vp.clientWidth || !vp.clientHeight) return;
	const b = bounds();
	const pad = 32;
	// Keep fitted boxes clear of the minimap in the bottom-right corner.
	const mm = document.body.classList.contains('no-minimap') ? 0 : $('minimap').getBoundingClientRect().height + 10;
	const w = vp.clientWidth - pad * 2;
	const h = vp.clientHeight - pad * 2 - mm;
	const z = Math.min(1.25, Math.max(0.25, Math.min(w / b.w, Math.max(60, h) / b.h)));
	zoom = z;
	pan.x = (vp.clientWidth - b.w * z) / 2 - b.x * z;
	pan.y = pad + (Math.max(60, h) - b.h * z) / 2 - b.y * z;
	applyView();
}

/** Display-only: keeps boxes from overlapping (and off negative space) without changing saved positions. */
function resolveOverlaps() {
	disp.clear();
	const placed = [];
	const order = [...state.flow.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
	for (const n of order) {
		const el = nodeEl(n.id);
		const h = el ? el.offsetHeight : 80;
		const x = Math.max(0, n.x);
		let y = Math.max(0, n.y);
		for (let guard = 0, moved = true; moved && guard < 500; guard++) {
			moved = false;
			for (const r of placed) {
				if (x < r.x + NODE_W + GAP && x + NODE_W + GAP > r.x && y < r.y + r.h + GAP && y + h + GAP > r.y) { y = r.y + r.h + GAP; moved = true; }
			}
		}
		const p = { x, y, h };
		placed.push(p);
		disp.set(n.id, p);
		if (el) { el.style.left = x + 'px'; el.style.top = y + 'px'; }
	}
}

function curve(a, b) {
	const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
	return 'M' + a.x + ' ' + a.y + ' C' + (a.x + dx) + ' ' + a.y + ', ' + (b.x - dx) + ' ' + b.y + ', ' + b.x + ' ' + b.y;
}

/** Routes a link around boxes it would otherwise pass behind, so it never looks attached to the wrong box. */
function route(edge, a, b) {
	const lo = Math.min(a.y, b.y), hi = Math.max(a.y, b.y);
	const blockers = state.flow.nodes.filter(n => n.id !== edge.from && n.id !== edge.to).map(n => disp.get(n.id)).filter(p => p &&
		p.x < Math.max(a.x, b.x) && p.x + NODE_W > Math.min(a.x, b.x) && p.y - 6 < hi && p.y + p.h + 6 > lo);
	if (!blockers.length) return { d: curve(a, b), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
	const above = Math.min(...blockers.map(p => p.y)) - GAP / 2;
	const below = Math.max(...blockers.map(p => p.y + p.h)) + GAP / 2;
	const y = Math.abs(above - lo) <= Math.abs(below - hi) ? above : below;
	const x1 = a.x + 24, x2 = b.x - 24;
	const r = 12;
	const sy = v => (y > v ? 1 : -1);
	const d = 'M' + a.x + ' ' + a.y + ' L' + (x1 - r) + ' ' + a.y + ' Q' + x1 + ' ' + a.y + ' ' + x1 + ' ' + (a.y + sy(a.y) * r) +
		' L' + x1 + ' ' + (y - sy(a.y) * r) + ' Q' + x1 + ' ' + y + ' ' + (x1 + r) + ' ' + y +
		' L' + (x2 - r) + ' ' + y + ' Q' + x2 + ' ' + y + ' ' + x2 + ' ' + (y + sy(b.y) * -r) +
		' L' + x2 + ' ' + (b.y + sy(b.y) * r) + ' Q' + x2 + ' ' + b.y + ' ' + (x2 + r) + ' ' + b.y + ' L' + b.x + ' ' + b.y;
	return { d, mid: { x: (x1 + x2) / 2, y } };
}

function anchor(id, side) {
	const p = disp.get(id) ?? { x: nodeById(id).x, y: nodeById(id).y, h: 60 };
	return { x: p.x + (side === 'out' ? NODE_W + 10 : -8), y: p.y + p.h / 2 };
}

function edgeText(edge) {
	const base = edge.type === 'subagent' ? 'delegates · not enforced' : 'loads skill';
	return base + (edge.state === 'added' ? ' (pending)' : edge.state === 'removed' ? ' (removing)' : '');
}

function edgeLabel(edge) {
	const verb = edge.type === 'subagent' ? 'delegates to' : 'loads skill';
	const where = edge.type === 'subagent' ? ' (Canvas only; Copilot does not enforce it)' : ' (written as skills:)';
	const suffix = edge.state === 'added' ? ', pending' : edge.state === 'removed' ? ', removing' : '';
	return nodeById(edge.from).name + ' ' + verb + ' ' + nodeById(edge.to).name + where + suffix;
}

function drawEdges() {
	$('edgeLayer').innerHTML = state.flow.edges.map(edge => {
		const marker = edge.type === 'subagent' ? (edge.state === 'removed' ? 'arrowR' : 'arrowA') : (edge.state === 'removed' ? 'dotR' : 'dotS');
		const a = anchor(edge.from, 'out');
		const b = anchor(edge.to, 'in');
		const { d, mid } = route(edge, a, b);
		const sel = selEdge === edge.id ? ' sel' : '';
		return '<g><path class="edge-hit" data-edge="' + esc(edge.id) + '" d="' + d + '" tabindex="0" role="button" aria-label="' + esc(edgeLabel(edge) + '. Enter selects; Delete removes.') + '"><title>' + esc(edgeLabel(edge)) + '</title></path>' +
			'<path class="edge ' + edge.type + ' ' + edge.state + sel + '" d="' + d + '" marker-end="url(#' + marker + ')"/>' +
			'<text class="edge-label ' + edge.type + ' ' + edge.state + '" x="' + mid.x + '" y="' + (mid.y - 6) + '" text-anchor="middle" aria-hidden="true">' + esc(edgeText(edge)) + '</text></g>';
	}).join('');
}

function sizeBoard() {
	const b = bounds();
	const w = Math.max(400, b.x + b.w + 200);
	const h = Math.max(300, b.y + b.h + 200);
	const board = $('board');
	board.style.width = w + 'px';
	board.style.height = h + 'px';
	$('edges').setAttribute('width', String(w));
	$('edges').setAttribute('height', String(h));
}

function renderFlow() {
	const active = document.activeElement;
	const focusedNode = active?.closest?.('[data-node]')?.dataset.node;
	const focusedEdge = active?.dataset?.edge;
	$('nodeLayer').innerHTML = state.flow.nodes.map(n => {
		const f = n.fields;
		const badges = (n.status === 'new' ? '<span class="badge p">new draft</span>' : n.status === 'edited' ? '<span class="badge p">draft</span>' : '') +
			(n.errors ? '<span class="badge e">' + plural(n.errors, 'error') + '</span>' : '');
		const meta = [n.kind === 'agent' ? esc(f.model[0] || 'default model') : '', n.kind === 'agent' && !f.userInvocable ? 'hidden from picker' : '', n.tokens != null ? '≈' + Number(n.tokens).toLocaleString() + ' tok (est.)' : '']
			.filter(Boolean).join(' · ');
		const tags = f.sdlc.map(s => '<span class="tag">' + esc(stageLabel(s)) + '</span>').join('') || '<span class="tag">untagged</span>';
		const status = n.status === 'saved' ? ', synced' : n.status === 'new' ? ', new draft' : ', has pending draft';
		return '<div class="node kind-' + n.kind + ' status-' + n.status + '" data-node="' + esc(n.id) + '" tabindex="0" role="button" aria-pressed="' + (flowSel === n.id) + '"' +
			' aria-label="' + esc(kindLabel(n.kind) + ' ' + n.name + status + '. Enter selects; arrow keys move it.') + '" style="left:' + n.x + 'px;top:' + n.y + 'px">' +
			'<span class="inport" aria-hidden="true"></span>' +
			'<div class="k">' + kindLabel(n.kind) + badges + '</div><div class="nm">' + esc(n.name) + '</div>' +
			'<div class="mt">' + meta + '</div><div class="mt">' + tags + '</div>' +
			(n.kind === 'agent' && n.editable ? '<button type="button" class="port" data-port="' + esc(n.id) + '" aria-label="Connect ' + esc(n.name) + ' (use the details panel to pick a target)" title="Drag onto an agent or skill">●</button>' : '') +
			'</div>';
	}).join('');
	resolveOverlaps();
	sizeBoard();
	drawEdges();
	if (fitPending && $('viewport').clientWidth) { fitPending = false; fitView(); } else applyView();
	if (focusedNode) nodeEl(focusedNode)?.focus({ preventScroll: true });
	else if (focusedEdge) $('edgeLayer').querySelector('[data-edge="' + CSS.escape(focusedEdge) + '"]')?.focus({ preventScroll: true });
}

function drawMinimap() {
	const svg = $('minimap');
	if (!state || mode !== 'flow' || document.body.classList.contains('no-minimap')) return;
	const vp = $('viewport');
	const b = bounds();
	const view = { x: -pan.x / zoom, y: -pan.y / zoom, w: vp.clientWidth / zoom, h: vp.clientHeight / zoom };
	const minX = Math.min(b.x, view.x), minY = Math.min(b.y, view.y);
	const maxX = Math.max(b.x + b.w, view.x + view.w), maxY = Math.max(b.y + b.h, view.y + view.h);
	const W = 180, H = 120;
	const s = Math.min(W / Math.max(1, maxX - minX), H / Math.max(1, maxY - minY));
	const ox = (W - (maxX - minX) * s) / 2 - minX * s;
	const oy = (H - (maxY - minY) * s) / 2 - minY * s;
	mini = { s, ox, oy };
	const X = v => (v * s + ox).toFixed(1);
	const Y = v => (v * s + oy).toFixed(1);
	let html = state.flow.edges.map(e => { const a = anchor(e.from, 'out'); const c = anchor(e.to, 'in'); return '<line class="mm-edge" x1="' + X(a.x) + '" y1="' + Y(a.y) + '" x2="' + X(c.x) + '" y2="' + Y(c.y) + '"/>'; }).join('');
	html += state.flow.nodes.map(n => { const p = disp.get(n.id) ?? { x: n.x, y: n.y, h: 60 }; return '<rect class="mm-' + n.kind + '" x="' + X(p.x) + '" y="' + Y(p.y) + '" width="' + Math.max(2, NODE_W * s).toFixed(1) + '" height="' + Math.max(2, p.h * s).toFixed(1) + '" rx="1.5"/>'; }).join('');
	html += '<rect class="mm-view" x="' + X(view.x) + '" y="' + Y(view.y) + '" width="' + (view.w * s).toFixed(1) + '" height="' + (view.h * s).toFixed(1) + '"/>';
	svg.innerHTML = html;
}

function minimapPan(event) {
	if (!mini) return;
	const r = $('minimap').getBoundingClientRect();
	const wx = (event.clientX - r.left - mini.ox) / mini.s;
	const wy = (event.clientY - r.top - mini.oy) / mini.s;
	const vp = $('viewport');
	pan.x = vp.clientWidth / 2 - wx * zoom;
	pan.y = vp.clientHeight / 2 - wy * zoom;
	applyView();
}

function itemFor(n) {
	if (n.draftId) return state.drafts.find(d => d.id === n.draftId) ?? null;
	return (n.kind === 'agent' ? state.agents : state.skills).find(i => i.fields.name === n.name) ?? null;
}

function flowProperties(t) {
	const n = t?.node;
	if (!n) {
		const pending = state.drafts.length;
		return '<h2>Flow board</h2><p class="hint">Drag boxes to arrange them, or use <em>Auto-layout</em>. Drag the <strong>●</strong> on an agent onto another agent to add a delegation, or onto a skill to load it. Drop <em>New agent</em> / <em>New skill</em> from the library to create one.</p>' +
			'<p class="hint"><span class="dest canvas">Canvas only</span> Positions and delegation links are saved in <code>.github/extensions/agent-builder/flow-layout.json</code>. ' + esc(HARNESS.label) + ' cannot enforce delegation links; they are written as guidance in the agent body.</p>' +
			'<h2>Pending drafts</h2>' + (pending ? '<ul class="list">' + state.drafts.map(d => '<li><button type="button" data-focus="' + esc(d.sourcePath ? d.kind + ':' + d.fields.name : 'draft:' + d.id) + '">' + esc(d.fields.name) + '<span class="meta">' + (d.sourcePath ? 'edit' : 'new ' + d.kind) + ' · ' + (d.validation.errors.length ? plural(d.validation.errors.length, 'error') : esc(syncState(d).text)) + '</span></button></li>').join('') + '</ul>' : '<p class="empty">No pending drafts.</p>');
	}
	const item = t.item;
	const out = state.flow.edges.filter(e => e.from === n.id);
	const into = state.flow.edges.filter(e => e.to === n.id);
	let html = '<h2>' + kindLabel(n.kind) + '</h2><p><strong>' + esc(n.name) + '</strong> ' + (item ? statePill(item) : '') + '</p>';
	if (selEdge) {
		const edge = state.flow.edges.find(e => e.id === selEdge);
		if (edge) html += '<p>Selected link: ' + esc(edgeLabel(edge)) + ' <button type="button" data-link="' + (edge.state === 'removed' ? 'connect' : 'disconnect') + '" data-from="' + esc(edge.from) + '" data-to="' + esc(edge.to) + '">' + (edge.state === 'removed' ? 'Undo remove' : 'Remove link') + '</button></p>';
	}
	if (item) {
		const count = (item.validation.diagnostics || []).length;
		if (count) html += '<p><button type="button" data-tab-jump="checks">' + plural(item.validation.errors.length, 'error') + ', ' + plural(item.validation.warnings.length, 'warning') + ': see Checks</button></p>';
	}
	if (n.kind === 'agent') {
		const subs = out.filter(e => e.type === 'subagent');
		const skills = out.filter(e => e.type === 'skill');
		const row = e => '<li><span>' + (e.type === 'subagent' ? 'delegates to ' : 'loads ') + '<strong>' + esc(nodeById(e.to).name) + '</strong>' + (e.state !== 'saved' ? ' <span class="hint">(' + (e.state === 'added' ? 'pending' : 'removing') + ')</span>' : '') + '</span>' +
			(n.editable ? '<button type="button" data-link="' + (e.state === 'removed' ? 'connect' : 'disconnect') + '" data-from="' + esc(e.from) + '" data-to="' + esc(e.to) + '">' + (e.state === 'removed' ? 'Undo' : 'Remove') + '</button>' : '') + '</li>';
		html += '<h2>Delegates to ' + canvasOnly('Canvas only · not enforced') + '</h2><ul class="list links">' + (subs.map(row).join('') || '<li class="empty">None.</li>') + '</ul>';
		html += '<h2>Skills ' + toFile(['skills']) + '</h2><ul class="list links">' + (skills.map(row).join('') || '<li class="empty">None.</li>') + '</ul>';
		if (n.missing && n.missing.length) html += '<div class="diag w"><strong>Warning:</strong> Not found: ' + esc(n.missing.join(', ')) + '<span class="fix">Suggested fix: create it, or remove the link.</span></div>';
		const linked = new Set(out.filter(e => e.state !== 'removed').map(e => e.to));
		const targets = state.flow.nodes.filter(x => x.id !== n.id && !linked.has(x.id) && !(x.kind === 'agent' && x.name === n.name));
		if (n.editable && targets.length) {
			html += '<label for="connectTarget">Connect to</label><div class="row"><select id="connectTarget" style="flex:1">' +
				targets.map(x => '<option value="' + esc(x.id) + '">' + (x.kind === 'agent' ? 'Delegate to agent: ' : 'Load skill: ') + esc(x.name) + (x.status === 'new' ? ' (draft)' : '') + '</option>').join('') +
				'</select><button type="button" id="connectBtn">Connect</button></div>';
		}
		if (!n.editable) html += '<p class="hint">This file has frontmatter the builder cannot rewrite. Edit links by hand.</p>';
	}
	html += '<h2>Used by</h2><ul class="list links">' + (into.map(e => '<li><span><strong>' + esc(nodeById(e.from).name) + '</strong> ' + (e.type === 'subagent' ? 'delegates to it' : 'loads it') + '</span></li>').join('') || '<li class="empty">Nothing links here.</li>') + '</ul>';
	if (n.tokens != null) html += '<p class="hint">Estimated context per run: ≈' + Number(n.tokens).toLocaleString() + ' tokens (estimate; see Tokens).</p>';
	html += '<div class="row" style="margin-top:10px"><button type="button" id="openEditor">Open in editor</button>' +
		(n.draftId ? '<button type="button" class="primary" id="flowApprove"' + (item && item.validation.errors.length ? ' disabled title="Fix errors first"' : '') + '>Review &amp; sync…</button><button type="button" class="danger" id="flowDiscard">Discard draft</button>' : '') + '</div>';
	return html;
}

function wireFlowProperties(t) {
	const n = t?.node;
	if (!n) return;
	$('connectBtn')?.addEventListener('click', () => link('connect', n.id, $('connectTarget').value));
	$('openEditor').onclick = () => {
		selection = n.draftId ? { type: 'draft', key: n.draftId } : { type: n.kind, key: n.name };
		setMode('editor');
		$('editor').querySelector('input,textarea,button')?.focus();
	};
	if ($('flowApprove')) $('flowApprove').onclick = () => reviewAndSync(n.draftId);
	if ($('flowDiscard')) $('flowDiscard').onclick = () => run(async () => {
		await api('DELETE', '/api/drafts/' + encodeURIComponent(n.draftId));
		if (n.status === 'new') flowSel = null;
		return 'Draft discarded.';
	});
}

function link(action, from, to) {
	return run(async () => {
		const result = await api('POST', '/api/flow/' + action, { from, to });
		selEdge = null;
		const names = nodeById(from).name + (action === 'connect' ? ' → ' : ' ⇢ ') + nodeById(to).name;
		if (!result.pending) return 'Link change undone; ' + nodeById(from).name + ' matches its files again.';
		const kind = result.link === 'subagent' ? ' (delegation, Canvas only)' : ' (skill)';
		return (action === 'connect' ? 'Linked ' : 'Removing ') + names + kind + '. Review & sync the draft to save it.';
	});
}

function selectNode(id, { scroll } = {}) {
	flowSel = id;
	selEdge = null;
	render();
	const el = nodeEl(id);
	if (!el) return;
	if (scroll) {
		const p = disp.get(id);
		const vp = $('viewport');
		const sx = p.x * zoom + pan.x, sy = p.y * zoom + pan.y;
		if (sx < 0 || sy < 0 || sx + NODE_W * zoom > vp.clientWidth || sy + p.h * zoom > vp.clientHeight) {
			pan.x = vp.clientWidth / 2 - (p.x + NODE_W / 2) * zoom;
			pan.y = vp.clientHeight / 2 - (p.y + p.h / 2) * zoom;
			applyView();
		}
	}
	el.focus({ preventScroll: true });
}

function savePosition(n) {
	api('PUT', '/api/flow/position', { id: n.id, x: n.x, y: n.y }).catch(error => say('Error: ' + error.message));
}

function finishInteraction() {
	interaction = null;
	if (queuedState) { state = queuedState; queuedState = null; render(); }
}

function autoLayout() {
	const nodes = state.flow.nodes;
	if (!nodes.length) return;
	const agents = nodes.filter(n => n.kind === 'agent');
	const skills = nodes.filter(n => n.kind === 'skill');
	const depth = new Map(agents.map(n => [n.id, 0]));
	const subs = state.flow.edges.filter(e => e.type === 'subagent' && e.state !== 'removed');
	for (let i = 0; i < agents.length; i++) {
		let changed = false;
		for (const e of subs) {
			const d = Math.min(agents.length, (depth.get(e.from) ?? 0) + 1);
			if (d > (depth.get(e.to) ?? 0)) { depth.set(e.to, d); changed = true; }
		}
		if (!changed) break;
	}
	const columns = [];
	for (const n of agents) (columns[depth.get(n.id)] ??= []).push(n);
	const positions = {};
	const COLW = NODE_W + 140;
	let col = 0;
	const place = list => {
		let y = 40;
		for (const n of list) { positions[n.id] = { x: 40 + col * COLW, y }; y += (disp.get(n.id)?.h ?? 80) + 32; }
		col++;
	};
	const parentY = n => {
		const ys = state.flow.edges.filter(e => e.to === n.id && e.state !== 'removed' && positions[e.from]).map(e => positions[e.from].y);
		return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Infinity;
	};
	for (const list of columns) {
		if (!list) continue;
		list.sort((a, b) => parentY(a) - parentY(b) || a.name.localeCompare(b.name));
		place(list);
	}
	if (skills.length) place(skills.sort((a, b) => parentY(a) - parentY(b) || a.name.localeCompare(b.name)));
	run(async () => {
		await api('PUT', '/api/flow/positions', { positions });
		fitPending = true;
		return 'Arranged ' + plural(nodes.length, 'box', 'boxes') + ' by delegation depth; skills on the right. Positions saved (Canvas only).';
	});
}

$('nodeLayer').addEventListener('pointerdown', event => {
	const el = event.target.closest('[data-node]');
	if (!el || event.button !== 0) return;
	const n = nodeById(el.dataset.node);
	const p = toBoard(event);
	const d = disp.get(n.id);
	if (event.target.closest('[data-port]')) {
		interaction = { type: 'link', from: n.id, start: anchor(n.id, 'out'), over: null };
	} else {
		interaction = { type: 'move', id: n.id, dx: p.x - d.x, dy: p.y - d.y, moved: false, el };
		el.classList.add('dragging');
	}
	el.setPointerCapture?.(event.pointerId);
	event.preventDefault();
});

$('viewport').addEventListener('pointerdown', event => {
	if (event.button !== 0 && event.button !== 1) return;
	if (event.target.closest('[data-node], .edge-hit, #dropForm, #minimap')) return;
	interaction = { type: 'pan', sx: event.clientX, sy: event.clientY, px: pan.x, py: pan.y, moved: false };
	$('viewport').classList.add('panning');
	$('viewport').setPointerCapture?.(event.pointerId);
	$('viewport').focus({ preventScroll: true });
	event.preventDefault();
});

document.addEventListener('pointermove', event => {
	if (!interaction) return;
	if (interaction.type === 'pan') {
		const dx = event.clientX - interaction.sx, dy = event.clientY - interaction.sy;
		if (Math.abs(dx) + Math.abs(dy) > 3) interaction.moved = true;
		pan.x = interaction.px + dx;
		pan.y = interaction.py + dy;
		applyView();
		return;
	}
	const box = $('viewport').getBoundingClientRect();
	const margin = 30;
	let auto = false;
	if (event.clientX > box.right - margin) { pan.x -= 12; auto = true; } else if (event.clientX < box.left + margin) { pan.x += 12; auto = true; }
	if (event.clientY > box.bottom - margin) { pan.y -= 12; auto = true; } else if (event.clientY < box.top + margin) { pan.y += 12; auto = true; }
	if (auto) applyView();
	const p = toBoard(event);
	if (interaction.type === 'move') {
		const d = disp.get(interaction.id);
		const x = Math.max(0, Math.round(p.x - interaction.dx));
		const y = Math.max(0, Math.round(p.y - interaction.dy));
		if (Math.abs(x - d.x) + Math.abs(y - d.y) < 2 && !interaction.moved) return;
		interaction.moved = true;
		disp.set(interaction.id, { ...d, x, y });
		interaction.el.style.left = x + 'px';
		interaction.el.style.top = y + 'px';
		drawEdges();
		drawMinimap();
		return;
	}
	$('tempEdge').setAttribute('d', curve(interaction.start, p));
	const over = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-node]')?.dataset.node ?? null;
	if (over !== interaction.over) {
		if (interaction.over) nodeEl(interaction.over)?.classList.remove('drop-target');
		interaction.over = over && over !== interaction.from ? over : null;
		if (interaction.over) nodeEl(interaction.over)?.classList.add('drop-target');
	}
});

document.addEventListener('pointerup', () => {
	if (!interaction) return;
	const it = interaction;
	if (it.type === 'pan') {
		$('viewport').classList.remove('panning');
		finishInteraction();
		if (!it.moved && (flowSel || selEdge)) { flowSel = null; selEdge = null; render(); }
		return;
	}
	if (it.type === 'move') {
		it.el.classList.remove('dragging');
		const n = nodeById(it.id);
		const d = disp.get(it.id);
		finishInteraction();
		if (it.moved && n) {
			n.x = d.x; n.y = d.y;
			savePosition(n);
			resolveOverlaps(); sizeBoard(); drawEdges(); drawMinimap();
		} else if (n) selectNode(it.id);
		return;
	}
	$('tempEdge').setAttribute('d', '');
	if (it.over) nodeEl(it.over)?.classList.remove('drop-target');
	finishInteraction();
	if (it.over) link('connect', it.from, it.over);
	else selectNode(it.from);
});

document.addEventListener('pointercancel', () => {
	if (!interaction) return;
	interaction.el?.classList.remove('dragging');
	$('viewport').classList.remove('panning');
	$('tempEdge').setAttribute('d', '');
	finishInteraction();
	render();
});

$('viewport').addEventListener('wheel', event => {
	if (event.target.closest('#dropForm')) return;
	event.preventDefault();
	const r = $('viewport').getBoundingClientRect();
	if (event.ctrlKey || event.metaKey) zoomAt(zoom * Math.exp(-event.deltaY * 0.0015), event.clientX - r.left, event.clientY - r.top);
	else { pan.x -= event.deltaX; pan.y -= event.deltaY; applyView(); }
}, { passive: false });

$('viewport').addEventListener('keydown', event => {
	if (event.target.closest('#dropForm') || event.ctrlKey || event.metaKey || event.altKey) return;
	const key = event.key;
	if (key === '+' || key === '=') { zoomBy(1.2); event.preventDefault(); return; }
	if (key === '-' || key === '_') { zoomBy(1 / 1.2); event.preventDefault(); return; }
	if (key === '0') { const vp = $('viewport'); zoomAt(1, vp.clientWidth / 2, vp.clientHeight / 2); event.preventDefault(); return; }
	if (key === 'f' || key === 'F') { fitView(); event.preventDefault(); return; }
	if (key === 'Escape' && (flowSel || selEdge)) { flowSel = null; selEdge = null; render(); $('viewport').focus(); event.preventDefault(); return; }
	if (event.target !== $('viewport')) return;
	const step = event.shiftKey ? 160 : 40;
	const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[key];
	if (!delta) return;
	event.preventDefault();
	pan.x += delta[0];
	pan.y += delta[1];
	applyView();
});

$('nodeLayer').addEventListener('keydown', event => {
	const el = event.target.closest('[data-node]');
	if (!el || event.target.closest('[data-port]')) return;
	const n = nodeById(el.dataset.node);
	if (event.key === 'Enter' || event.key === ' ') {
		event.preventDefault();
		selectNode(n.id);
		if (prefs.inspectorTab !== 'properties') setTab('properties');
		if (isNarrow()) togglePanel('right', true);
		$('review').querySelector('select,button')?.focus();
		return;
	}
	const step = event.shiftKey ? 50 : 10;
	const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
	if (!delta) return;
	event.preventDefault();
	event.stopPropagation();
	const d = disp.get(n.id);
	n.x = Math.max(0, d.x + delta[0]);
	n.y = Math.max(0, d.y + delta[1]);
	disp.set(n.id, { ...d, x: n.x, y: n.y });
	el.style.left = n.x + 'px';
	el.style.top = n.y + 'px';
	drawEdges();
	drawMinimap();
	clearTimeout(n.saveTimer);
	n.saveTimer = setTimeout(() => { savePosition(n); resolveOverlaps(); drawEdges(); drawMinimap(); }, 400);
});

$('nodeLayer').addEventListener('click', event => {
	const port = event.target.closest('[data-port]');
	if (port && event.detail === 0) { selectNode(port.dataset.port); setTab('properties'); $('connectTarget')?.focus(); }
});

function selectEdge(id) {
	const edge = state.flow.edges.find(e => e.id === id);
	if (!edge) return;
	flowSel = edge.from;
	selEdge = edge.id;
	render();
}
$('edgeLayer').addEventListener('click', event => {
	const hit = event.target.closest('[data-edge]');
	if (hit) selectEdge(hit.dataset.edge);
});
$('edgeLayer').addEventListener('keydown', event => {
	const hit = event.target.closest('[data-edge]');
	if (!hit) return;
	const edge = state.flow.edges.find(e => e.id === hit.dataset.edge);
	if (!edge) return;
	if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectEdge(edge.id); }
	else if ((event.key === 'Delete' || event.key === 'Backspace') && edge.state !== 'removed') { event.preventDefault(); link('disconnect', edge.from, edge.to); }
});

$('minimap').addEventListener('pointerdown', event => {
	event.preventDefault();
	minimapPan(event);
	const move = e => minimapPan(e);
	const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
	document.addEventListener('pointermove', move);
	document.addEventListener('pointerup', up);
});

$('review').addEventListener('click', event => {
	const linkBtn = event.target.closest('[data-link]');
	if (linkBtn && mode === 'flow') { link(linkBtn.dataset.link, linkBtn.dataset.from, linkBtn.dataset.to); return; }
	const focusBtn = event.target.closest('[data-focus]');
	if (focusBtn) { selectNode(focusBtn.dataset.focus, { scroll: true }); return; }
	const gotoBtn = event.target.closest('[data-goto]');
	if (gotoBtn) { goToField(gotoBtn.dataset.goto); return; }
	const jump = event.target.closest('[data-tab-jump]');
	if (jump) { setTab(jump.dataset.tabJump); $('itab-' + jump.dataset.tabJump).focus(); return; }
	const preview = event.target.closest('[data-preview]');
	if (preview) { previewMode = preview.dataset.preview; renderInspector(); $('review').querySelector('[data-preview="' + previewMode + '"]')?.focus(); }
});

function openDropForm(kind, p) {
	if (mode !== 'flow') setMode('flow');
	dropPos = { x: Math.max(0, Math.round(p.x)), y: Math.max(0, Math.round(p.y)) };
	const form = $('dropForm');
	form.hidden = false;
	form.style.left = dropPos.x + 'px';
	form.style.top = dropPos.y + 'px';
	$('dropKind').value = kind;
	$('dropDescription').value = '';
	$('dropDescription').focus({ preventScroll: true });
}

document.querySelectorAll('[data-new]').forEach(chip => {
	chip.addEventListener('dragstart', event => {
		event.dataTransfer.setData('text/plain', 'new:' + chip.dataset.new);
		event.dataTransfer.effectAllowed = 'copy';
	});
	chip.addEventListener('click', () => {
		if (isNarrow()) closeDrawers();
		openDropForm(chip.dataset.new, { x: (40 - pan.x) / zoom, y: (60 - pan.y) / zoom });
	});
});
$('viewport').addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; });
$('viewport').addEventListener('drop', event => {
	event.preventDefault();
	const data = event.dataTransfer.getData('text/plain');
	if (data === 'new:agent' || data === 'new:skill') openDropForm(data.slice(4), toBoard(event));
});
$('dropForm').addEventListener('pointerdown', event => event.stopPropagation());
$('dropCancel').onclick = () => { $('dropForm').hidden = true; $('viewport').focus(); };
$('dropForm').addEventListener('keydown', event => { if (event.key === 'Escape') { $('dropForm').hidden = true; $('viewport').focus(); } });
$('dropForm').addEventListener('submit', event => {
	event.preventDefault();
	run(async () => {
		const draft = await api('POST', '/api/drafts', { kind: $('dropKind').value, description: $('dropDescription').value, position: dropPos });
		$('dropForm').hidden = true;
		flowSel = 'draft:' + draft.id;
		return 'Draft "' + draft.fields.name + '" created on the board. Connect it, then review & sync.';
	});
});
$('zoomIn').onclick = () => zoomBy(1.2);
$('zoomOut').onclick = () => zoomBy(1 / 1.2);
$('zoomReset').onclick = () => { const vp = $('viewport'); zoomAt(1, vp.clientWidth / 2, vp.clientHeight / 2); };
$('fitView').onclick = () => fitView();
$('autoLayout').onclick = () => autoLayout();
$('toggleMinimap').onclick = () => {
	const hidden = document.body.classList.toggle('no-minimap');
	$('toggleMinimap').setAttribute('aria-pressed', String(!hidden));
	drawMinimap();
};
$('tabEditor').onclick = () => setMode('editor');
$('tabFlow').onclick = () => setMode('flow');
setupTabKeys(document.querySelector('header .tabs'), tab => setMode(tab.id === 'tabFlow' ? 'flow' : 'editor'));
new ResizeObserver(() => { if (mode === 'flow' && state) { if (fitPending) renderFlow(); else drawMinimap(); } }).observe($('viewport'));

document.addEventListener('keydown', event => {
	if (event.key === 'Escape' && isNarrow() && (document.body.classList.contains('drawer-left') || document.body.classList.contains('drawer-right')) && !$('syncDialog').open) {
		const side = document.body.classList.contains('drawer-left') ? 'left' : 'right';
		closeDrawers();
		document.querySelector('header [data-toggle-panel="' + side + '"]').focus();
	}
});

async function run(task) {
	try {
		say('Working…');
		const message = await task();
		await refresh();
		say(message || 'Done.');
	} catch (error) {
		say('Error: ' + error.message);
		await refresh().catch(() => {});
	}
}

async function refresh() {
	const res = await fetch('/api/state', { cache: 'no-store' });
	if (!res.ok) throw new Error('Could not load state');
	state = await res.json();
	render({ keepEditor: dirty });
}

$('sdlcFilter').innerHTML = '<option value="">All stages</option>' + STAGES.map(s => '<option value="' + esc(s.id) + '">' + esc(s.label) + '</option>').join('');
$('search').addEventListener('input', () => renderLists());
$('sdlcFilter').addEventListener('change', () => renderLists());
document.addEventListener('click', event => {
	const btn = event.target.closest('[data-select]');
	if (!btn) return;
	if (isNarrow()) closeDrawers();
	if (mode === 'flow') {
		const draft = btn.dataset.select === 'draft' ? state.drafts.find(d => d.id === btn.dataset.key) : null;
		const id = draft ? (draft.sourcePath ? draft.kind + ':' + draft.fields.name : 'draft:' + draft.id) : btn.dataset.select + ':' + btn.dataset.key;
		selectNode(id, { scroll: true });
		return;
	}
	if (dirty && !confirm('Discard unsaved changes in the editor?')) return;
	selection = { type: btn.dataset.select, key: btn.dataset.key };
	dirty = false;
	render();
	$('editor').querySelector('input,textarea,button')?.focus();
});
$('createForm').addEventListener('submit', event => {
	event.preventDefault();
	run(async () => {
		const draft = await api('POST', '/api/drafts', { kind: $('newKind').value, description: $('newDescription').value });
		selection = { type: 'draft', key: draft.id };
		dirty = false;
		$('newDescription').value = '';
		if (mode !== 'editor') setMode('editor');
		return 'Draft "' + draft.fields.name + '" created. Review it, then sync.';
	});
});
$('syncRoster').onclick = () => openRosterDialog();

applyPanels();
const events = new EventSource('/api/events');
events.addEventListener('state', event => {
	const next = JSON.parse(event.data);
	if (interaction) { queuedState = next; return; }
	state = next;
	render({ keepEditor: dirty });
});
events.addEventListener('failure', event => say('Error: ' + JSON.parse(event.data).error));
refresh().catch(error => say('Error: ' + error.message));
</script>
</body>
</html>`;
}
