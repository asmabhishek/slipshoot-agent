// Flow designer model: the Canvas model file (board positions and Canvas-only delegations) and the agent/skill graph.
// No Copilot SDK imports so validate.mjs can check the layout file in CI.
import fs from 'node:fs/promises';
import path from 'node:path';
import { contractError } from './contract.mjs';
import { writeFileAtomic } from './catalog.mjs';

const FORMAT = 'slipshoot-agent-builder-flow';
// v1 stored positions only; v2 adds Canvas-only delegation metadata. Both are read; v2 is written.
const VERSION = 2;
const READABLE_VERSIONS = [1, 2];
const MAX_COORD = 20000;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ITEM_NODE_ID = /^(agent|skill):([a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const DRAFT_NODE_ID = /^draft:([\w-]{1,80})$/;
const COLUMNS = { agent: 40, skill: 400, draft: 760 };
const ROW = { top: 40, step: 120 };

export function layoutPathFor(root) {
	return path.join(root, '.github', 'extensions', 'agent-builder', 'flow-layout.json');
}

function isPosition(value) {
	return value && typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.y) && Math.abs(value.x) <= MAX_COORD && Math.abs(value.y) <= MAX_COORD;
}

/** Validates and rounds a board position from untrusted input. */
export function readPosition(input) {
	if (!isPosition(input)) throw contractError('INVALID_INPUT', `x and y must be numbers between -${MAX_COORD} and ${MAX_COORD}.`);
	return { x: Math.round(input.x), y: Math.round(input.y) };
}

function isDelegations(value) {
	return (
		value &&
		typeof value === 'object' &&
		!Array.isArray(value) &&
		Object.entries(value).every(([name, list]) => NAME.test(name) && Array.isArray(list) && list.every(item => typeof item === 'string' && NAME.test(item)))
	);
}

export function validateLayout(data) {
	return (
		data?.format === FORMAT &&
		READABLE_VERSIONS.includes(data.version) &&
		data.positions &&
		typeof data.positions === 'object' &&
		!Array.isArray(data.positions) &&
		Object.entries(data.positions).every(([id, position]) => ITEM_NODE_ID.test(id) && isPosition(position)) &&
		(data.delegations === undefined || isDelegations(data.delegations))
	);
}

/**
 * Reads the Canvas model: board positions keyed by "agent:<name>" / "skill:<name>" and intended delegations
 * keyed by agent name. Delegations are Canvas-only: the Copilot harness has no field that enforces them.
 */
export async function readCanvasModel(filePath) {
	let raw;
	try {
		raw = await fs.readFile(filePath, 'utf8');
	} catch (error) {
		if (error?.code === 'ENOENT') return { positions: {}, delegations: {} };
		throw contractError('STORAGE_ERROR', `Unable to read flow layout: ${error.message}`);
	}
	let data;
	try {
		data = JSON.parse(raw);
	} catch {
		throw contractError('CORRUPT_LAYOUT', `Flow layout "${filePath}" is not valid JSON. Fix or remove it.`);
	}
	if (!validateLayout(data)) throw contractError('CORRUPT_LAYOUT', `Flow layout "${filePath}" has an unrecognized format or version.`);
	return { positions: data.positions, delegations: data.delegations ?? {} };
}

/** Returns saved positions only. */
export async function readLayout(filePath) {
	return (await readCanvasModel(filePath)).positions;
}

const sortKeys = object => Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));

/**
 * Applies changes and writes the Canvas model atomically with sorted keys.
 * positions: id -> position (null removes); delegations: agent name -> list (empty or null removes).
 */
export async function updateCanvasModel(filePath, { positions: positionChanges = {}, delegations: delegationChanges = {} }) {
	const model = await readCanvasModel(filePath);
	const positions = { ...model.positions };
	for (const [id, position] of Object.entries(positionChanges)) {
		if (!ITEM_NODE_ID.test(id)) throw contractError('INVALID_INPUT', `Unknown board node "${id}".`);
		if (position === null) delete positions[id];
		else positions[id] = readPosition(position);
	}
	const delegations = { ...model.delegations };
	for (const [name, list] of Object.entries(delegationChanges)) {
		if (!NAME.test(name)) throw contractError('INVALID_INPUT', `Unknown agent "${name}".`);
		if (!list || list.length === 0) delete delegations[name];
		else delegations[name] = [...new Set(list)];
	}
	const data = { format: FORMAT, version: VERSION, positions: sortKeys(positions), delegations: sortKeys(delegations) };
	await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

/** Applies position changes (null removes). */
export async function updateLayout(filePath, changes) {
	await updateCanvasModel(filePath, { positions: changes });
}

/**
 * Builds board nodes and edges. Edit drafts overlay their file's node; new drafts get their own node.
 * Edge state: "saved" (in file and draft), "added" (draft only) or "removed" (file only, pending approval).
 */
export function buildFlow(state, positions) {
	const editDrafts = new Map(state.drafts.filter(draft => draft.sourcePath).map(draft => [path.resolve(draft.sourcePath), draft]));
	const nodes = [];
	const estimateOf = name => state.estimates.agents.find(entry => entry.name === name)?.total ?? null;
	for (const item of [...state.agents, ...state.skills]) {
		const draft = editDrafts.get(path.resolve(item.path));
		nodes.push({
			id: `${item.kind}:${item.fields.name}`,
			kind: item.kind,
			name: item.fields.name,
			status: draft ? 'edited' : 'saved',
			draftId: draft?.id ?? null,
			editable: !item.complex,
			fields: draft?.fields ?? item.fields,
			savedFields: item.fields,
			errors: (draft?.validation ?? item.validation).errors.length,
			warnings: (draft?.validation ?? item.validation).warnings.length,
			tokens: item.kind === 'agent' ? (draft?.estimate.total ?? estimateOf(item.fields.name)) : Math.ceil(item.text.length / 4),
			saved: positions[`${item.kind}:${item.fields.name}`] ?? null,
		});
	}
	for (const draft of state.drafts.filter(entry => !entry.sourcePath)) {
		nodes.push({
			id: `draft:${draft.id}`,
			kind: draft.kind,
			name: draft.fields.name,
			status: 'new',
			draftId: draft.id,
			editable: true,
			fields: draft.fields,
			savedFields: null,
			errors: draft.validation.errors.length,
			warnings: draft.validation.warnings.length,
			tokens: draft.estimate.total,
			saved: draft.position ?? null,
		});
	}
	const nextRow = { agent: 0, skill: 0, draft: 0 };
	for (const node of nodes) {
		const column = node.status === 'new' ? 'draft' : node.kind;
		node.x = node.saved?.x ?? COLUMNS[column];
		node.y = node.saved?.y ?? ROW.top + ROW.step * nextRow[column]++;
		delete node.saved;
	}

	const byName = new Map();
	for (const node of nodes) {
		const key = `${node.kind}:${node.name}`;
		if (!byName.has(key) || node.status !== 'new') byName.set(key, node.id);
	}
	const edges = [];
	for (const node of nodes.filter(entry => entry.kind === 'agent')) {
		node.missing = [];
		for (const [field, type, targetKind] of [['agents', 'subagent', 'agent'], ['skills', 'skill', 'skill']]) {
			const now = node.fields[field] ?? [];
			const before = node.savedFields?.[field] ?? [];
			for (const name of [...new Set([...before, ...now])]) {
				const to = byName.get(`${targetKind}:${name}`);
				if (!to) {
					if (now.includes(name)) node.missing.push(`${targetKind} ${name}`);
					continue;
				}
				const edgeState = now.includes(name) ? (before.includes(name) ? 'saved' : 'added') : 'removed';
				// Delegation links are Canvas metadata only; skill links are written as `skills:` in the agent file.
				edges.push({ id: `${node.id}>${to}`, from: node.id, to, type, state: edgeState, writtenToFile: type === 'skill' });
			}
		}
	}
	for (const node of nodes) delete node.savedFields;
	return { nodes, edges };
}
