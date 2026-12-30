import assert from 'node:assert/strict';
import test from 'node:test';
import { backfillRequirements } from './backfill.mjs';
import { DEFAULT_CONFIG, analyseFlow, extractRefs, parseQuestionsMarkdown, parseRequirementsMarkdown, parseStoriesMarkdown, traceFrom } from './contract.mjs';
import { layoutFlow } from './layout.mjs';

const config = {
	...DEFAULT_CONFIG,
	tags: { ...DEFAULT_CONFIG.tags, stack: ['python', 'redis'] },
	stackSkills: { python: 'python' },
	backfill: { default: { type: 'feature', area: [] }, byPrefix: { 'FR-CAP-': { type: 'foundational', area: ['data'] } }, byId: { 'NFR-1': { area: ['infra'] } } },
};

const legacy = [
	'## 5.1 Capture',
	'',
	'| ID | Requirement | Phase |',
	'|---|---|---|',
	'| FR-CAP-1 | Capture leads with a\\|pipe. | P0 |',
	'| FR-AGT-2 | Reply to leads. | P1 |',
	'',
	'## 6. Non-functional',
	'',
	'| ID | Area | Requirement |',
	'|---|---|---|',
	'| NFR-1 | **Durability** | Never lose a lead. |',
	'',
].join('\r\n');

const questions = [
	'## Part B',
	'',
	'| ID | Question | Recommended default | Blocks | Update on resolution | Status | Answer / decision | Blocking |',
	'|---|---|---|---|---|---|---|---|',
	'| OQ-B01 | Which consent? | Opt-in | ENG-1 | FR-AGT-2, NFR-1/2 | Open | | no |',
	'| OQ-B02 | Which CRM? | None | — | Req §5.1, FR-CAP | Open | | |',
	'',
].join('\n');

const stories = [
	'## Epic E1',
	'',
	'| ID | Story | Acceptance criteria | Size | Depends | Blocked by | Traces |',
	'|---|---|---|---|---|---|---|',
	'| FND-ENG-1 | Set up CI. | CI runs. | S | — | OQ-B02 | FR-CAP-1 |',
	'| FND-ENG-2 | Lint. | Lint runs. | S | ENG-1 | — | 6 |',
	'',
].join('\n');

function flowFrom(requirementsText, extra = {}) {
	return analyseFlow({
		requirements: parseRequirementsMarkdown(requirementsText, config).requirements,
		questions: parseQuestionsMarkdown(questions).questions,
		stories: parseStoriesMarkdown(stories, config).stories,
		skills: ['python'],
		config,
		...extra,
	});
}

test('extractRefs resolves shorthand, groups, short story IDs and sections', () => {
	const refs = extractRefs('FR-AGT-4b, NFR-7/8, FR-CON, GOV-3, AGT-4, OQ-A05, Req §5.11', {
		config,
		storyIds: new Set(['FND-GOV-3']),
	});
	assert.deepEqual([...refs.requirements], ['FR-AGT-4b', 'NFR-7', 'NFR-8']);
	assert.deepEqual([...refs.families], ['FR-CON']);
	assert.deepEqual([...refs.stories], ['FND-GOV-3']);
	assert.deepEqual([...refs.questions], ['OQ-A05']);
	assert.deepEqual([...refs.sections], ['5.11']);
});

test('backfill adds columns once, keeps escaped pipes and renames the NFR title column', () => {
	const first = backfillRequirements(legacy, config);
	assert.equal(first.rows, 3);
	assert.match(first.text, /\| ID \| Title \| Requirement \| Type \| Area \| Stack \| Depends on \| Version \|/);
	assert.match(first.text, /a\\\|pipe\. \| P0 \| foundational \| data \| — \| — \| 1 \|/);
	assert.match(first.text, /\| NFR-1 \| \*\*Durability\*\* .* \| non-functional \| infra \| — \| — \| 1 \|/);
	assert.ok(first.text.includes('\r\n'));
	assert.equal(backfillRequirements(first.text, config).rows, 0);
	const parsed = parseRequirementsMarkdown(first.text, config).requirements;
	assert.equal(parsed.find(r => r.id === 'NFR-1').title, 'Durability');
});

test('analyseFlow links both sides, computes readiness, waves and gaps', () => {
	const text = backfillRequirements(legacy, config).text.replace('| Reply to leads. | P1 | feature | — | — | — | 1 |', '| Reply to leads. | P1 | feature | data | redis | FR-CAP-1, FR-XYZ-9 | 1 |');
	const flow = flowFrom(text);
	const node = id => flow.nodes.find(n => n.id === id);
	const has = (from, to, kind) => flow.links.some(l => l.from === from && l.to === to && l.kind === kind);

	assert.ok(has('FR-AGT-2', 'FR-CAP-1', 'depends-on'));
	assert.ok(has('FR-AGT-2', 'OQ-B01', 'blocked-by'));
	assert.ok(has('FND-ENG-1', 'OQ-B01', 'blocked-by'), 'short story ID in Blocks');
	assert.ok(has('FND-ENG-1', 'FR-CAP-1', 'refines'));
	assert.ok(flow.links.some(l => l.from === 'FR-CAP-1' && l.to === 'OQ-B02' && l.via === 'group'));
	assert.ok(flow.links.some(l => l.from === 'FND-ENG-2' && l.to === 'NFR-1' && l.via === 'section'));

	assert.equal(node('FR-CAP-1').status, 'ready', 'story with criteria names it; group links do not block');
	assert.equal(node('FR-AGT-2').wave, 2);
	const codes = node('FR-AGT-2').gaps.map(g => g.code).sort();
	assert.deepEqual(codes, ['G-AC', 'G-LINK', 'G-NFR', 'G-SKILL'], 'OQ-B01 is marked Blocking: no');
	assert.equal(node('FR-AGT-2').status, 'draft');
	assert.deepEqual(traceFrom('FR-AGT-2', flow.links).upstream.sort(), ['FR-CAP-1', 'OQ-B01', 'OQ-B02', 'stack:redis']);
});

test('cycles, secrets and unknown tags are integrity errors', () => {
	const base = backfillRequirements(legacy, config).text
		.replace('| P0 | foundational | data | — | — | 1 |', '| P0 | foundational | data | — | FR-AGT-2 | 1 |')
		.replace('| Reply to leads. | P1 | feature | — | — | — | 1 |', '| Reply to leads. password=abcdefghijklmnopqrstu | P1 | feature | mystery | — | FR-CAP-1 | x |');
	const flow = flowFrom(base);
	const codes = flow.summary.integrityErrors.map(g => `${g.node}:${g.code}`).sort();
	assert.deepEqual(codes, ['FR-AGT-2:C-TAG', 'FR-AGT-2:C-VERSION', 'FR-AGT-2:G-CYCLE', 'FR-AGT-2:G-SECRET', 'FR-CAP-1:G-CYCLE']);
	assert.equal(flow.nodes.find(n => n.id === 'FR-AGT-2').wave, null);
});

test('layoutFlow places lanes top to bottom and ends with the approval gate and hand-off', () => {
	const flow = flowFrom(backfillRequirements(legacy, config).text);
	const layout = layoutFlow(flow, { groupBy: 'type' });
	const pos = id => layout.positions[id];
	assert.ok(pos('FR-CAP-1').y < pos('FR-AGT-2').y, 'foundational lane above feature lane');
	assert.ok(pos('FR-AGT-2').y < pos('NFR-1').y, 'feature lane above non-functional lane');
	assert.ok(pos('gate:requirements-approval').y > pos('NFR-1').y);
	assert.ok(pos('handoff:orchestrate').y > pos('gate:requirements-approval').y);
	assert.deepEqual(layout.lanes.map(l => l.key), ['foundational', 'feature', 'non-functional']);
	const byWave = layoutFlow(flow, { groupBy: 'wave' });
	assert.deepEqual(byWave.lanes.map(l => l.key), ['wave 1']);
});
