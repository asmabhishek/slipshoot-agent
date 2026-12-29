import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
	applyAddQuestion,
	applyQuestionUpdate,
	buildSummary,
	parseOpenQuestionsMarkdown,
} from './markdown.mjs';
import { createBoardServer } from './server.mjs';
import { getViewState, saveViewState } from './storage.mjs';

const SAMPLE_MD = [
	'# Sample — Open Questions',
	'',
	'## Priority order',
	'',
	'| Tier | Questions | Why |',
	'|---|---|---|',
	'| **Now** | OQ-B01, B02 | Needed first |',
	'| **Deferred** | OQ-A01 | Later |',
	'',
	'## Part A — Architecture',
	'',
	'| ID | Question | Recommended default | Blocks | Update on resolution | Status | Answer / decision |',
	'|---|---|---|---|---|---|---|',
	'| OQ-A01 | **Cloud?** | Azure | ENG-1 | Req §9 | Deferred | Waiting |',
	'',
	'## Part B — Business',
	'',
	'| ID | Question | Recommended default | Blocks | Update on resolution | Status | Answer / decision |',
	'|---|---|---|---|---|---|---|',
	'| OQ-B01 | **Market?** | India | CMP-1 | Req §2 | Open | |',
	'| OQ-B02 | **Buyers?** | Both B2B \\| B2C | — | Req §3 | Open | |',
	'',
	'## Change log',
	'',
	'| Date | Change | By |',
	'|---|---|---|',
	'| 2026-12-01 | Created. | Draft |',
	'',
].join('\r\n');

test('parses parts, priority tiers, escaped pipes, and updates losslessly', () => {
	const parsed = parseOpenQuestionsMarkdown(SAMPLE_MD);
	assert.equal(parsed.eol, '\r\n');
	assert.equal(parsed.parts.length, 2);
	assert.equal(parsed.questions.length, 3);
	assert.equal(parsed.questions[1].tier, 'Now');
	assert.equal(parsed.questions[2].recommendedDefault, 'Both B2B | B2C');

	const { text } = applyQuestionUpdate(parsed, {
		id: 'OQ-B01',
		status: 'Resolved',
		answer: 'India only | Hindi & English',
		decidedBy: 'Owner',
		date: '2026-12-28',
	});

	const reparsed = parseOpenQuestionsMarkdown(text);
	const b01 = reparsed.questions.find(q => q.id === 'OQ-B01');
	assert.equal(b01.status, 'Resolved');
	assert.equal(b01.answer, 'India only | Hindi & English (Owner, 2026-12-28)');
	assert.match(text, /\| 2026-12-28 \| Resolved OQ-B01: India only \\\| Hindi & English \(Owner, 2026-12-28\) \| Owner \|/);

	const addedResult = applyAddQuestion(reparsed, {
		part: 'B',
		id: 'OQ-B03',
		question: 'New question?',
		recommendedDefault: 'Default value',
		date: '2026-12-28',
	});
	const reparsed2 = parseOpenQuestionsMarkdown(addedResult.text);
	assert.equal(reparsed2.questions.length, 4);
	assert.equal(buildSummary(reparsed2).statusCounts.Open, 2);
});

test('storage isolates per file path and rejects corrupt state without overwriting', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'oq-board-storage-'));
	const stateFile = path.join(dir, 'state.json');
	const fileA = path.join(dir, 'a', 'Open_Questions.md');
	const fileB = path.join(dir, 'b', 'Open_Questions.md');

	await saveViewState(fileA, { status: 'Open', selectedId: 'OQ-B01' }, stateFile);
	await saveViewState(fileB, { status: 'Deferred', selectedId: 'OQ-A01' }, stateFile);

	const viewA = await getViewState(fileA, stateFile);
	const viewB = await getViewState(fileB, stateFile);
	assert.equal(viewA.status, 'Open');
	assert.equal(viewA.selectedId, 'OQ-B01');
	assert.equal(viewB.status, 'Deferred');
	assert.equal(viewB.selectedId, 'OQ-A01');

	const corruptContent = '{"format":"wrong","version":99}';
	await fs.writeFile(stateFile, corruptContent, 'utf8');
	await assert.rejects(() => getViewState(fileA, stateFile), { code: 'CORRUPT_STATE' });
	assert.equal(await fs.readFile(stateFile, 'utf8'), corruptContent);

	await fs.rm(dir, { recursive: true, force: true });
});

test('HTTP board server serves UI and persists updates to disk', async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'oq-board-server-'));
	const mdPath = path.join(dir, 'Open_Questions.md');
	const statePath = path.join(dir, 'state.json');
	await fs.writeFile(mdPath, SAMPLE_MD, 'utf8');

	const board = await createBoardServer({ filePath: mdPath, stateFilePath: statePath });
	try {
		const htmlRes = await fetch(board.url);
		assert.equal(htmlRes.status, 200);
		const html = await htmlRes.text();
		assert.match(html, /Open Questions Board/);

		const stateRes = await fetch(`${board.url}api/state`);
		assert.equal(stateRes.status, 200);
		const initial = await stateRes.json();
		assert.equal(initial.summary.totalCount, 3);

		const updateRes = await fetch(`${board.url}api/questions/default`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: 'OQ-B01', decidedBy: 'Tester', date: '2026-12-28' }),
		});
		assert.equal(updateRes.status, 200);
		const after = await updateRes.json();
		assert.equal(after.summary.statusCounts.Defaulted, 1);

		const diskText = await fs.readFile(mdPath, 'utf8');
		assert.match(diskText, /\| OQ-B01 \| .* \| Defaulted \|/);
	} finally {
		await board.close();
		await fs.rm(dir, { recursive: true, force: true });
	}
});
