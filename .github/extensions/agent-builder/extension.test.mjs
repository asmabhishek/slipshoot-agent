import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBuilder } from './builder.mjs';
import { scanHarness } from './catalog.mjs';
import { parseItemFile, renderItemFile, suggestName } from './contract.mjs';
import { createPrefsStore } from './drafts.mjs';
import { createBuilderServer } from './server.mjs';
import { analyzeWorkflow } from './workflow.mjs';
import { decide } from '../../hooks/edit-scope.mjs';

const AGENT = `---
name: reviewer
description: Reviews code. Use for PRs (OQ-A##, notes: none).
tools: ["read", "search"]
target: github-copilot
---

Review the change.
`;

async function tempRepo() {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-builder-'));
	await fs.mkdir(path.join(root, '.github', 'agents'), { recursive: true });
	await fs.mkdir(path.join(root, '.github', 'skills', 'triage'), { recursive: true });
	await fs.writeFile(path.join(root, '.github', 'agents', 'reviewer.agent.md'), AGENT);
	await fs.writeFile(
		path.join(root, '.github', 'skills', 'triage', 'SKILL.md'),
		'---\nname: triage\ndescription: Triage bugs. Use when a bug is reported.\nlicense: MIT\n---\n\n# Triage\n\nSteps.\n',
	);
	await fs.writeFile(path.join(root, 'AGENTS.md'), '# AGENTS.md\r\n\r\nRepo guide.\r\n');
	return { root, builder: createBuilder({ root, draftsPath: path.join(root, '.drafts', 'drafts.json'), mcpToolsPath: path.join(root, '.drafts', 'mcp-tools.json') }) };
}

test('round-trips frontmatter, keeps unknown keys and writes invocation and SDLC fields', () => {
	const { fields, frontmatterRaw, complex } = parseItemFile('agent', AGENT, 'reviewer');
	assert.equal(complex, false);
	assert.equal(fields.description, 'Reviews code. Use for PRs (OQ-A##, notes: none).');
	const text = renderItemFile('agent', { ...fields, sdlc: ['test', 'build'], model: ['claude-sonnet-5'], userInvocable: false }, frontmatterRaw);
	assert.match(text, /^---\nname: reviewer\ndescription: "Reviews code\. Use for PRs \(OQ-A##, notes: none\)\."\ntools: \["read", "search"\]\ntarget: github-copilot\nmodel: claude-sonnet-5\nuser-invocable: false\ndisable-model-invocation: false\nmetadata:\n  sdlc-stages: test,build\n---\n\nReview the change\.\n$/);
	const reparsed = parseItemFile('agent', text, 'reviewer').fields;
	assert.deepEqual(reparsed.sdlc, ['test', 'build']);
	assert.equal(reparsed.description, fields.description);
	assert.equal(reparsed.userInvocable, false);
	assert.throws(() => renderItemFile('agent', fields, 'name: x\nhooks:\n  PreToolUse:\n    - command: x'), { code: 'UNSUPPORTED_FRONTMATTER' });
});

test('creates from a description, approves to the repo and keeps the AGENTS.md roster in sync', async () => {
	const { root, builder } = await tempRepo();
	const draft = await builder.createDraft({ kind: 'agent', description: 'Writes release notes from merged PRs', skills: ['triage'], sdlc: ['deploy'], model: ['gpt-6.2-sol'] });
	assert.equal(draft.fields.name, 'writes-release-notes');
	assert.deepEqual(draft.validation.errors, []);
	assert.ok(draft.estimate.skills > 0, 'attached skill counts toward the estimate');
	assert.equal(await fs.readFile(path.join(root, '.github', 'agents', 'writes-release-notes.agent.md'), 'utf8').catch(() => null), null);

	const result = await builder.approveDraft(draft.id);
	assert.equal(result.written, '.github/agents/writes-release-notes.agent.md');
	assert.equal(result.rosterChanged, true);
	const agentsMd = await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8');
	assert.match(agentsMd, /\| `writes-release-notes` \| Writes release notes from merged PRs \| gpt-6\.2-sol \| `triage` \| - \| Deploy \| yes \| yes \|\r\n/);
	assert.ok(!/[^\r]\n/.test(agentsMd), 'keeps CRLF line endings');

	const scan = await scanHarness(root);
	assert.equal(scan.roster.inSync, true);
	const agent = scan.agents.find(item => item.fields.name === 'writes-release-notes');
	const estimate = scan.estimates.agents.find(item => item.name === agent.fields.name);
	assert.equal(estimate.own, Math.ceil(agent.text.length / 4));
	assert.equal(estimate.skills, Math.ceil(scan.skills[0].text.length / 4));
	assert.equal(estimate.total, scan.estimates.base.total + estimate.own + estimate.skills);
	assert.equal((await builder.getCatalog({ sdlc: 'deploy' })).agents.length, 1);
	assert.equal((await builder.getState()).drafts.length, 0);
});

test('edits an existing skill, preserving unknown keys, and refuses stale or duplicate writes', async () => {
	const { root, builder } = await tempRepo();
	const draft = await builder.editItem({ kind: 'skill', name: 'triage' });
	await builder.updateDraft(draft.id, { sdlc: ['monitor'], userInvocable: false });
	await builder.approveDraft(draft.id);
	const skill = await fs.readFile(path.join(root, '.github', 'skills', 'triage', 'SKILL.md'), 'utf8');
	assert.match(skill, /license: MIT\nuser-invocable: false\ndisable-model-invocation: false\nmetadata:\n  sdlc-stages: monitor\n/);

	const stale = await builder.editItem({ kind: 'agent', name: 'reviewer' });
	await fs.appendFile(path.join(root, '.github', 'agents', 'reviewer.agent.md'), 'changed elsewhere\n');
	await assert.rejects(builder.approveDraft(stale.id), { code: 'CONFLICT' });

	const duplicate = await builder.createDraft({ kind: 'agent', name: 'reviewer', description: 'Another reviewer' });
	await assert.rejects(builder.approveDraft(duplicate.id), { code: 'VALIDATION_FAILED' });
	await assert.rejects(builder.createDraft({ kind: 'skill', description: 'x', model: ['gpt-6-luna'] }), { code: 'INVALID_INPUT' });
});

test('wires agents on the flow board through drafts and keeps board positions', async () => {
	const { root, builder } = await tempRepo();
	const reviewerPath = path.join(root, '.github', 'agents', 'reviewer.agent.md');
	const helper = await builder.createDraft({ kind: 'agent', name: 'helper', description: 'Helps the reviewer.', position: { x: 500.4, y: 80 } });
	assert.deepEqual((await builder.getFlow()).nodes.find(node => node.id === `draft:${helper.id}`).x, 500);
	await builder.approveDraft(helper.id);
	const layout = JSON.parse(await fs.readFile(path.join(root, '.github', 'extensions', 'agent-builder', 'flow-layout.json'), 'utf8'));
	assert.deepEqual(layout.positions['agent:helper'], { x: 500, y: 80 });

	const linked = await builder.connect({ from: 'agent:reviewer', to: 'agent:helper' });
	assert.equal(linked.pending, true);
	await builder.connect({ from: 'agent:reviewer', to: 'skill:triage' });
	const pending = (await builder.getFlow()).edges.filter(edge => edge.from === 'agent:reviewer').map(edge => [edge.to, edge.type, edge.state]);
	assert.deepEqual(pending.sort(), [['agent:helper', 'subagent', 'added'], ['skill:triage', 'skill', 'added']]);
	assert.equal(await fs.readFile(reviewerPath, 'utf8'), AGENT, 'nothing is written before approval');

	await builder.disconnect({ from: 'agent:reviewer', to: 'skill:triage' });
	await builder.approveDraft(linked.draftId);
	const written = await fs.readFile(reviewerPath, 'utf8');
	assert.match(written, /tools: \["read", "search", "agent"\]\n/);
	assert.doesNotMatch(written, /^agents:/m, 'Copilot export never writes agents: frontmatter');
	assert.match(written, /## Delegation\n[\s\S]*not a restriction[\s\S]*- `helper`: Helps the reviewer\./);
	const layoutPath = path.join(root, '.github', 'extensions', 'agent-builder', 'flow-layout.json');
	assert.deepEqual(JSON.parse(await fs.readFile(layoutPath, 'utf8')).delegations, { reviewer: ['helper'] }, 'the delegation is Canvas metadata');
	assert.doesNotMatch(written, /skills:/);
	assert.match(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8'), /\| `reviewer` \| .* \| - \| `helper` \| - \| yes \| yes \|/);
	assert.deepEqual((await builder.getFlow()).edges.map(edge => [edge.id, edge.state]), [['agent:reviewer>agent:helper', 'saved']]);

	await builder.disconnect({ from: 'agent:reviewer', to: 'agent:helper' });
	assert.equal((await builder.getFlow()).edges[0].state, 'removed');
	assert.equal((await builder.connect({ from: 'agent:reviewer', to: 'agent:helper' })).pending, false, 'undoing a change drops the draft');
	await assert.rejects(builder.connect({ from: 'skill:triage', to: 'agent:helper' }), { code: 'INVALID_INPUT' });
	await assert.rejects(builder.connect({ from: 'agent:helper', to: 'agent:helper' }), { code: 'INVALID_INPUT' });
	await assert.rejects(builder.setPosition({ id: 'agent:helper', x: 'left', y: 0 }), { code: 'INVALID_INPUT' });
	assert.equal((await builder.getState()).drafts.length, 0);

	await fs.writeFile(reviewerPath, AGENT);
	const model = JSON.parse(await fs.readFile(layoutPath, 'utf8'));
	await fs.writeFile(layoutPath, JSON.stringify({ ...model, delegations: {} }));
	await builder.connect({ from: 'agent:reviewer', to: 'agent:helper' });
	assert.equal((await builder.disconnect({ from: 'agent:reviewer', to: 'agent:helper' })).pending, false, 'the auto-added agent tool is removed with the last subagent');
});

test('names, retitles and checks new drafts the way a canvas user expects', async () => {
	assert.equal(suggestName('Coding agent that implements features and fixes in Python and TypeScript.'), 'coding-agent');
	assert.equal(suggestName('Code review agent that reviews Python and TypeScript changes.'), 'code-review-agent');
	assert.equal(suggestName('Python coding conventions for this repo (FastAPI, ruff).', 'skill'), 'python');
	assert.equal(suggestName('TypeScript coding conventions for this repo.', 'skill'), 'typescript');
	assert.equal(suggestName('Code review checklist for Python and TypeScript changes.', 'skill'), 'code-review');

	const { builder } = await tempRepo();
	const skill = await builder.createDraft({ kind: 'skill', description: 'Python coding conventions for this repo.' });
	assert.equal(skill.fields.name, 'python');
	assert.ok(skill.validation.diagnostics.some(d => d.field === 'body' && d.severity === 'error'), 'template placeholders block a new draft');
	const renamed = await builder.updateDraft(skill.id, { name: 'py-style' });
	assert.match(renamed.fields.body, /^# Py Style$/m, 'the body title follows the rename');

	const agent = await builder.createDraft({ kind: 'agent', name: 'coder', description: 'Writes code.', skills: ['py-style'] });
	const skillDiag = agent.validation.diagnostics.find(d => d.field === 'skills');
	assert.equal(skillDiag.severity, 'warning', 'a linked draft is not reported as missing');
	assert.match(skillDiag.message, /draft/);

	const positioned = await builder.createDraft({ kind: 'agent', name: 'placed', description: 'Has a place.', position: { x: 300, y: 120 } });
	assert.deepEqual(positioned.canvasChanges.position, { from: `draft:${positioned.id}`, id: 'agent:placed', before: null, after: { x: 300, y: 120 } }, 'the sync diff shows the board position move');
});

test('keeps an edit draft when its file changes on disk and can rebase it', async () => {
	const { root, builder } = await tempRepo();
	const reviewerPath = path.join(root, '.github', 'agents', 'reviewer.agent.md');
	const draft = await builder.editItem({ kind: 'agent', name: 'reviewer' });
	await builder.updateDraft(draft.id, { description: 'Reviews code carefully.' });
	await fs.appendFile(reviewerPath, 'changed elsewhere\n');
	const again = await builder.editItem({ kind: 'agent', name: 'reviewer' });
	assert.equal(again.id, draft.id);
	assert.equal(again.fields.description, 'Reviews code carefully.', 'reopening never drops the user edits');
	assert.equal(again.stale, true);
	assert.ok(again.validation.diagnostics.some(d => d.field === 'conflict'));
	const rebased = await builder.editItem({ kind: 'agent', name: 'reviewer', rebase: true });
	assert.equal(rebased.stale, false);
	assert.equal(rebased.fields.description, 'Reviews code carefully.');
	await builder.approveDraft(rebased.id);
	assert.match(await fs.readFile(reviewerPath, 'utf8'), /description: Reviews code carefully\./);
});

test('serves the page with name fields and a banner, and reports health', async () => {
	const { root, builder } = await tempRepo();
	const server = await createBuilderServer({ builder, prefs: createPrefsStore(path.join(root, '.drafts', 'prefs.json')) });
	try {
		const html = await (await fetch(server.url)).text();
		for (const id of ['banner', 'newName', 'dropName']) assert.match(html, new RegExp(`id="${id}"`));
		assert.deepEqual(await (await fetch(new URL('/api/health', server.url))).json(), { ok: true, codeStale: false });
		assert.equal((await (await fetch(new URL('/api/state', server.url))).json()).runtime.codeStale, false);
	} finally {
		await server.close();
	}
});

test('models a gated workflow: typed links, hand-offs to steps, step wiring and trace order', async () => {
	const { root, builder } = await tempRepo();
	const layoutPath = path.join(root, '.github', 'extensions', 'agent-builder', 'flow-layout.json');
	const helper = await builder.createDraft({ kind: 'agent', name: 'helper', description: 'Fixes code. Use after approval.', tools: ['read', 'edit'] });
	await builder.approveDraft(helper.id);
	await builder.upsertStep({ name: 'request', type: 'start', label: 'Request', next: ['agent:reviewer'] });
	await builder.upsertStep({ name: 'plan-approval', type: 'gate', label: 'Plan approval', approver: 'Tech lead' });
	await assert.rejects(builder.upsertStep({ name: 'Bad Name', type: 'gate' }), { code: 'INVALID_INPUT' });
	await assert.rejects(builder.upsertStep({ name: 'x', type: 'gate', next: ['agent:nobody'] }), { code: 'INVALID_INPUT' });

	const typed = await builder.connect({ from: 'agent:reviewer', to: 'agent:helper', kind: 'on-fail', maxLoops: 3 });
	await builder.connect({ from: 'agent:reviewer', to: 'step:plan-approval' });
	const edges = (await builder.getFlow()).edges.filter(edge => edge.from === 'agent:reviewer');
	assert.deepEqual(edges.map(edge => [edge.to, edge.type, edge.kind ?? null, edge.back ?? null]).sort(), [['agent:helper', 'subagent', 'on-fail', true], ['step:plan-approval', 'handoff', null, null]]);
	await builder.approveDraft(typed.draftId);
	const written = await fs.readFile(path.join(root, '.github', 'agents', 'reviewer.agent.md'), 'utf8');
	assert.match(written, /- `helper`: Fixes code\. \(only when your checks fail: send the evidence back; at most 3 fix loops, then stop and report\)/);
	assert.match(written, /## Hand-off\n\n- .*Plan approval/);
	const model = JSON.parse(await fs.readFile(layoutPath, 'utf8'));
	assert.deepEqual(model.links, { 'reviewer>helper': { kind: 'on-fail', maxLoops: 3 } });
	assert.deepEqual(model.handoffs, { reviewer: ['plan-approval'] });

	assert.equal((await builder.connect({ from: 'step:plan-approval', to: 'agent:helper' })).pending, false, 'step links save straight to the model');
	const { workflow } = await builder.getState();
	assert.deepEqual(workflow.order, ['step:request', 'agent:reviewer', 'step:plan-approval', 'agent:helper']);
	assert.deepEqual(workflow.diagnostics.filter(d => d.severity === 'error'), []);
	assert.ok(!workflow.diagnostics.some(d => /without passing a human gate/.test(d.message)), 'the edit agent sits behind the gate');
	await assert.rejects(builder.deleteStep({ name: 'plan-approval' }), { code: 'IN_USE' });
	await builder.disconnect({ from: 'step:request', to: 'agent:reviewer' });
	assert.deepEqual(JSON.parse(await fs.readFile(layoutPath, 'utf8')).steps.request, { type: 'start', label: 'Request' });
	await builder.deleteStep({ name: 'request' });
	assert.equal(JSON.parse(await fs.readFile(layoutPath, 'utf8')).steps.request, undefined);
});

test('analyzes workflows: gates before pipelines and edits, loops need an exit kind', () => {
	const agents = [
		{ name: 'router', tools: ['read', 'agent'], delegates: ['coder'] },
		{ name: 'coder', tools: ['read', 'edit', 'agent'], delegates: ['tester'], handoffs: ['deploy'] },
		{ name: 'tester', tools: ['read', 'agent'], delegates: ['coder'], links: {} },
	];
	const steps = { start: { type: 'start', next: ['agent:router'] }, deploy: { type: 'pipeline', workflow: 'cd.yml' } };
	const messages = analyzeWorkflow({ agents, steps }).diagnostics.map(d => d.severity + ': ' + d.message);
	assert.ok(messages.includes('warning: Loop without an exit kind: coder → tester → coder.'), messages.join('\n'));
	assert.ok(messages.includes('warning: coder can edit files and is reachable from the start without passing a human gate.'));
	assert.ok(messages.includes('error: Pipeline "deploy" is reachable without passing a human gate.'));

	agents[2].links = { coder: { kind: 'on-fail', maxLoops: 2 } };
	agents[0].delegates = [];
	agents[0].handoffs = ['gate'];
	const fixed = analyzeWorkflow({ agents, steps: { ...steps, gate: { type: 'gate', approver: 'Lead', next: ['agent:coder'] } } });
	assert.deepEqual(fixed.diagnostics, []);
	assert.deepEqual(fixed.order, ['step:start', 'agent:router', 'step:gate', 'agent:coder', 'step:deploy', 'agent:tester']);
});

test('renders role contracts and edit-scope hooks, and the hook denies edits outside the scope', () => {
	const fields = parseItemFile('agent', AGENT, 'reviewer').fields;
	const plain = renderItemFile('agent', fields, parseItemFile('agent', AGENT, 'reviewer').frontmatterRaw);
	assert.doesNotMatch(plain, /Role contract|hooks:/, 'no contract or scope means no new output');
	const text = renderItemFile('agent', { ...fields, contract: { inputs: 'Approved plan', output: 'Goal; next action.', outputWords: 120, checks: 'Tests pass', stop: 'Scope ends' }, editScope: ['src/**'] }, '');
	assert.match(text, /hooks:\n {2}preToolUse:\n {4}- type: command\n {6}command: node \.github\/hooks\/edit-scope\.mjs "src\/\*\*"\n {6}timeoutSec: 10\n/);
	assert.match(text, /## Role contract\n\n- \*\*Inputs:\*\* Approved plan\n- \*\*Output:\*\* Goal; next action\. Keep it under 120 words\.\n- \*\*Done when:\*\* Tests pass\n- \*\*Stop:\*\* Scope ends/);
	const reparsed = parseItemFile('agent', text, 'reviewer');
	assert.equal(reparsed.complex, false);
	assert.deepEqual(reparsed.fields.editScope, ['src/**']);

	const root = path.resolve('/repo');
	const edit = file => ({ toolName: 'edit', toolArgs: JSON.stringify({ path: file }), cwd: root });
	assert.equal(decide(edit('src/a/b.ts'), ['src/**'], root), null);
	assert.match(decide(edit('docs/x.md'), ['src/**'], root), /outside the approved scope/);
	assert.match(decide(edit('../other/x.md'), ['src/**'], root), /outside the repository/);
	assert.equal(decide({ toolName: 'view', toolArgs: { path: 'docs/x.md' } }, ['src/**'], root), null, 'read tools pass');
	const patch = { toolName: 'apply_patch', toolArgs: { input: '*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: docs/b.md\n*** End Patch' }, cwd: root };
	assert.match(decide(patch, ['src/**'], root), /docs\/b\.md is outside/);
});

const FAKE_STDIO_MCP = `
let buf = '';
const send = m => process.stdout.write(JSON.stringify(m) + '\\n');
process.stdin.on('data', c => {
	buf += c;
	let i;
	while ((i = buf.indexOf('\\n')) !== -1) {
		const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
		if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
		if (msg.method === 'tools/list' && !msg.params.cursor) send({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'get_run' }], nextCursor: 'p2' } });
		if (msg.method === 'tools/list' && msg.params.cursor === 'p2') send({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'list_runs' }] } });
	}
});
`;

test('discovers real MCP server/tool names over stdio and Streamable HTTP, caches them and checks agent tools', async () => {
	const { root, builder } = await tempRepo();
	await fs.writeFile(path.join(root, 'fake-mcp.mjs'), FAKE_STDIO_MCP);
	let sessionSeen = false;
	const httpServer = http.createServer(async (req, res) => {
		let body = '';
		for await (const chunk of req) body += chunk;
		const msg = JSON.parse(body);
		if (msg.method !== 'initialize') sessionSeen ||= req.headers['mcp-session-id'] === 's1';
		if (msg.id === undefined) { res.writeHead(202).end(); return; }
		const result = msg.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'h', version: '1' } } : { tools: [{ name: 'query_logs' }] };
		res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 's1' });
		res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`);
	});
	await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
	try {
		await fs.mkdir(path.join(root, '.vscode'));
		await fs.writeFile(path.join(root, '.vscode', 'mcp.json'), `{
			// JSONC with comments, as VS Code writes it
			"servers": {
				"ci": { "type": "stdio", "command": "node", "args": ["\${workspaceFolder}/fake-mcp.mjs"] },
				"logs": { "type": "http", "url": "http://127.0.0.1:${httpServer.address().port}/mcp" },
				"secret": { "command": "node", "env": { "TOKEN": "\${input:token}" } },
			},
		}`);
		const result = await builder.discoverMcpTools({ timeoutMs: 15000 });
		assert.deepEqual(result.servers.ci.tools, ['ci/get_run', 'ci/list_runs'], 'follows nextCursor pages');
		assert.deepEqual(result.servers.logs.tools, ['logs/query_logs']);
		assert.ok(sessionSeen, 'sends the Mcp-Session-Id back');
		assert.equal(result.servers.secret.status, 'skipped', 'servers that need a VS Code prompt are not started');

		const state = await builder.getState();
		assert.deepEqual(state.mcpTools.ci.tools, ['get_run', 'list_runs'], 'cached per user and returned in state');
		const draft = await builder.createDraft({ kind: 'agent', name: 'releaser', description: 'Checks CI. Use before a release.', sdlc: ['deploy'], tools: ['read', 'ci/get_run', 'ci/deploy', 'logs/*'] });
		const messages = draft.validation.diagnostics.map(d => d.message).join('\n');
		assert.match(messages, /"ci" did not list a tool named "deploy"/);
		assert.doesNotMatch(messages, /get_run|logs/, 'discovered tools and server/* pass');
		await assert.rejects(builder.discoverMcpTools({ servers: ['nope'] }), { code: 'INVALID_INPUT' });
	} finally {
		await new Promise(resolve => httpServer.close(resolve));
	}
});