import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBuilder } from './builder.mjs';
import { scanHarness } from './catalog.mjs';
import { parseItemFile, renderItemFile } from './contract.mjs';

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
	return { root, builder: createBuilder({ root, draftsPath: path.join(root, '.drafts', 'drafts.json') }) };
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
