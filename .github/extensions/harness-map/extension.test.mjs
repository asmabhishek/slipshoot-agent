import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildHarnessMap } from './map.mjs';
import { createHarnessServer } from './server.mjs';

test('discovers harness nodes, derives file relationships, and reports absent hooks', async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-map-'));
	try {
		await fs.mkdir(path.join(root, '.github', 'agents'), { recursive: true });
		await fs.mkdir(path.join(root, '.github', 'skills', 'answer-questions'), { recursive: true });
		await fs.mkdir(path.join(root, 'backend'), { recursive: true });
		await fs.writeFile(
			path.join(root, '.github', 'agents', 'question-helper.agent.md'),
			'---\nname: Question Helper\ndescription: Uses answer-questions for domain decisions.\n---\nSee .github/skills/answer-questions/SKILL.md for the workflow.\n',
			'utf8',
		);
		await fs.writeFile(
			path.join(root, '.github', 'skills', 'answer-questions', 'SKILL.md'),
			'# Answer questions\nUpdate the requirements documents after decisions.\n',
			'utf8',
		);
		await fs.writeFile(path.join(root, 'AGENTS.md'), '# Repository instructions\nFollow the project rules.\n', 'utf8');
		await fs.writeFile(path.join(root, 'backend', 'AGENTS.md'), '# Backend instructions\nKeep domain logic separated.\n', 'utf8');

		const result = await buildHarnessMap(root);
		assert.equal(result.counts.agent, 1);
		assert.equal(result.counts.skill, 1);
		assert.equal(result.counts.instruction, 2);
		assert.equal(result.counts.hook, 0);
		assert.equal(result.nodes.find(node => node.kind === 'agent').title, 'Question Helper');
		assert.ok(result.edges.some(edge => edge.from.includes('question-helper') && edge.to.includes('answer-questions')));
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

test('serves a refreshed map and accessible canvas UI', async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-map-server-'));
	await fs.writeFile(path.join(root, 'AGENTS.md'), '# Instructions\n', 'utf8');
	const server = await createHarnessServer({ root });
	try {
		const htmlResponse = await fetch(server.url);
		assert.equal(htmlResponse.status, 200);
		const html = await htmlResponse.text();
		assert.match(html, /Harness Map/);
		assert.match(html, /aria-live="polite"/);

		const mapResponse = await fetch(`${server.url}api/map`);
		assert.equal(mapResponse.status, 200);
		assert.equal((await mapResponse.json()).counts.instruction, 1);

		await fs.mkdir(path.join(root, '.github', 'hooks'), { recursive: true });
		await fs.writeFile(path.join(root, '.github', 'hooks', 'before-agent.sh'), 'echo hook\n', 'utf8');
		const refreshResponse = await fetch(`${server.url}api/refresh`, { method: 'POST' });
		assert.equal(refreshResponse.status, 200);
		assert.equal((await refreshResponse.json()).counts.hook, 1);
	} finally {
		await server.close();
		await fs.rm(root, { recursive: true, force: true });
	}
});
