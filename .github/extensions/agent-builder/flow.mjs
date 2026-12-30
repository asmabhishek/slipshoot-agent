// Flow designer model: the Canvas model file (board positions, Canvas-only delegations and workflow data) and the board graph.
// No Copilot SDK imports so validate.mjs can check the layout file in CI.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BACK_LINK_KINDS, LINK_KINDS, STEP_TYPES, contractError } from './contract.mjs';
import { writeFileAtomic } from './catalog.mjs';

const FORMAT = 'slipshoot-agent-builder-flow';
// v1 stored positions only; v2 adds Canvas-only delegations; v3 adds workflow steps, link kinds, hand-offs and role contracts.
// All are read; v3 is written.
const VERSION = 3;
const READABLE_VERSIONS = [1, 2, 3];
const MAX_COORD = 20000;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ITEM_NODE_ID = /^(agent|skill):([a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const STEP_NODE_ID = /^step:([a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const DRAFT_NODE_ID = /^draft:([\w-]{1,80})$/;
const STEP_REF = /^(agent|step):([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const COLUMNS = { agent: 40, skill: 400, draft: 760, step: 1120 };
const ROW = { top: 40, step: 120 };
const EMPTY_MODEL = () => ({ positions: {}, delegations: {}, links: {}, handoffs: {}, contracts: {}, steps: {} });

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

const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
const isText = (value, max = 600) => value === undefined || (typeof value === 'string' && value.length <= max);
const isCount = value => value === undefined || (Number.isInteger(value) && value > 0 && value <= 1_000_000);

function isDelegations(value) {
	return isMap(value) && Object.entries(value).every(([name, list]) => NAME.test(name) && Array.isArray(list) && list.every(item => typeof item === 'string' && NAME.test(item)));
}

/** A link setting: kind plus optional loop limit and condition. "next" without a condition is never stored. */
export function isLinkSetting(value) {
	return isMap(value) && LINK_KINDS.includes(value.kind) && (value.maxLoops === undefined || (Number.isInteger(value.maxLoops) && value.maxLoops >= 1 && value.maxLoops <= 10)) && isText(value.condition, 200);
}

export function isContract(value) {
	return isMap(value) && ['inputs', 'output', 'checks', 'stop'].every(key => isText(value[key])) && isCount(value.outputWords) && isCount(value.tokenBudget);
}

export function isStep(value) {
	return (
		isMap(value) &&
		STEP_TYPES.includes(value.type) &&
		isText(value.label, 80) &&
		isText(value.approver, 120) &&
		isText(value.workflow, 200) &&
		isText(value.note, 400) &&
		(value.next === undefined || (Array.isArray(value.next) && value.next.every(ref => typeof ref === 'string' && STEP_REF.test(ref))))
	);
}

export function validateLayout(data) {
	return (
		data?.format === FORMAT &&
		READABLE_VERSIONS.includes(data.version) &&
		isMap(data.positions) &&
		Object.entries(data.positions).every(([id, position]) => (ITEM_NODE_ID.test(id) || STEP_NODE_ID.test(id)) && isPosition(position)) &&
		(data.delegations === undefined || isDelegations(data.delegations)) &&
		(data.links === undefined || (isMap(data.links) && Object.entries(data.links).every(([id, link]) => /^[a-z0-9-]+>[a-z0-9-]+$/.test(id) && isLinkSetting(link)))) &&
		(data.handoffs === undefined || isDelegations(data.handoffs)) &&
		(data.contracts === undefined || (isMap(data.contracts) && Object.entries(data.contracts).every(([name, contract]) => NAME.test(name) && isContract(contract)))) &&
		(data.steps === undefined || (isMap(data.steps) && Object.entries(data.steps).every(([name, step]) => NAME.test(name) && isStep(step))))
	);
}

/**
 * Reads the Canvas model: board positions keyed by "agent:<name>" / "skill:<name>" / "step:<name>", intended delegations,
 * link kinds keyed "<from>><to>", hand-offs (agent -> workflow steps), role contracts and workflow steps (start, human gate, pipeline).
 * All of it is Canvas-only: the Copilot harness has no fields that enforce it; agent files get generated guidance instead.
 */
export async function readCanvasModel(filePath) {
	let raw;
	try {
		raw = await fs.readFile(filePath, 'utf8');
	} catch (error) {
		if (error?.code === 'ENOENT') return EMPTY_MODEL();
		throw contractError('STORAGE_ERROR', `Unable to read flow layout: ${error.message}`);
	}
	let data;
	try {
		data = JSON.parse(raw);
	} catch {
		throw contractError('CORRUPT_LAYOUT', `Flow layout "${filePath}" is not valid JSON. Fix or remove it.`);
	}
	if (!validateLayout(data)) throw contractError('CORRUPT_LAYOUT', `Flow layout "${filePath}" has an unrecognized format or version.`);
	return {
		positions: data.positions,
		delegations: data.delegations ?? {},
		links: data.links ?? {},
		handoffs: data.handoffs ?? {},
		contracts: data.contracts ?? {},
		steps: data.steps ?? {},
	};
}

/** Returns saved positions only. */
export async function readLayout(filePath) {
	return (await readCanvasModel(filePath)).positions;
}

const sortKeys = object => Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));

/** Link settings that start at one agent, keyed by delegate name. */
export function linksFrom(model, agent) {
	const out = {};
	for (const [id, link] of Object.entries(model.links ?? {})) {
		const [from, to] = id.split('>');
		if (from === agent) out[to] = { ...link };
	}
	return out;
}

/** Drops "next" links without a condition (the default) so they are not stored. */
export function cleanLinks(links) {
	const out = {};
	for (const [name, link] of Object.entries(links ?? {})) {
		if (!link || (link.kind === 'next' && !link.condition)) continue;
		out[name] = { kind: link.kind, ...(link.kind === 'on-fail' && link.maxLoops ? { maxLoops: link.maxLoops } : {}), ...(link.condition ? { condition: link.condition } : {}) };
	}
	return out;
}

/** Drops empty contract text so an empty form stores nothing. */
export function cleanContract(contract) {
	if (!contract) return null;
	const out = {};
	for (const key of ['inputs', 'output', 'checks', 'stop']) if (String(contract[key] ?? '').trim()) out[key] = String(contract[key]).trim();
	for (const key of ['outputWords', 'tokenBudget']) if (contract[key]) out[key] = contract[key];
	return Object.keys(out).length > 0 ? out : null;
}

/**
 * Applies changes and writes the Canvas model atomically with sorted keys.
 * positions: id -> position (null removes); delegations / handoffs: agent -> list (empty or null removes);
 * links: agent -> { delegate: setting } (replaces that agent's links); contracts: agent -> contract (null removes);
 * steps: name -> step (null removes).
 */
export async function updateCanvasModel(filePath, changes) {
	const model = await readCanvasModel(filePath);
	const { positions: positionChanges = {}, delegations: delegationChanges = {}, links: linkChanges = {}, handoffs: handoffChanges = {}, contracts: contractChanges = {}, steps: stepChanges = {} } = changes;
	const positions = { ...model.positions };
	for (const [id, position] of Object.entries(positionChanges)) {
		if (!ITEM_NODE_ID.test(id) && !STEP_NODE_ID.test(id)) throw contractError('INVALID_INPUT', `Unknown board node "${id}".`);
		if (position === null) delete positions[id];
		else positions[id] = readPosition(position);
	}
	const replaceLists = (current, listChanges) => {
		const next = { ...current };
		for (const [name, list] of Object.entries(listChanges)) {
			if (!NAME.test(name)) throw contractError('INVALID_INPUT', `Unknown agent "${name}".`);
			if (!list || list.length === 0) delete next[name];
			else next[name] = [...new Set(list)];
		}
		return next;
	};
	const delegations = replaceLists(model.delegations, delegationChanges);
	const handoffs = replaceLists(model.handoffs, handoffChanges);
	let links = { ...model.links };
	for (const [agent, settings] of Object.entries(linkChanges)) {
		if (!NAME.test(agent)) throw contractError('INVALID_INPUT', `Unknown agent "${agent}".`);
		links = Object.fromEntries(Object.entries(links).filter(([id]) => id.split('>')[0] !== agent));
		for (const [to, link] of Object.entries(cleanLinks(settings))) {
			if (!isLinkSetting(link)) throw contractError('INVALID_INPUT', `Invalid link setting for ${agent} -> ${to}.`);
			links[`${agent}>${to}`] = link;
		}
	}
	// A link setting only means something while its delegation exists.
	links = Object.fromEntries(Object.entries(links).filter(([id]) => {
		const [from, to] = id.split('>');
		return (delegations[from] ?? []).includes(to);
	}));
	const contracts = { ...model.contracts };
	for (const [agent, contract] of Object.entries(contractChanges)) {
		const clean = cleanContract(contract);
		if (!clean) delete contracts[agent];
		else if (!isContract(clean)) throw contractError('INVALID_INPUT', `Invalid role contract for ${agent}.`);
		else contracts[agent] = clean;
	}
	const steps = { ...model.steps };
	for (const [name, step] of Object.entries(stepChanges)) {
		if (!NAME.test(name)) throw contractError('INVALID_INPUT', `Invalid step name "${name}".`);
		if (step === null) delete steps[name];
		else if (!isStep(step)) throw contractError('INVALID_INPUT', `Invalid workflow step "${name}".`);
		else steps[name] = sortKeys(step);
	}
	const data = {
		format: FORMAT,
		version: VERSION,
		positions: sortKeys(positions),
		delegations: sortKeys(delegations),
		links: sortKeys(links),
		handoffs: sortKeys(handoffs),
		contracts: sortKeys(contracts),
		steps: sortKeys(steps),
	};
	await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

/** Applies position changes (null removes). */
export async function updateLayout(filePath, changes) {
	await updateCanvasModel(filePath, { positions: changes });
}

const stepNode = (name, step, saved) => ({
	id: `step:${name}`,
	kind: 'step',
	name,
	stepType: step.type,
	label: step.label || name,
	approver: step.approver ?? '',
	workflow: step.workflow ?? '',
	note: step.note ?? '',
	next: step.next ?? [],
	status: 'saved',
	draftId: null,
	editable: true,
	fields: null,
	errors: 0,
	warnings: 0,
	tokens: null,
	saved,
});

const sameLink = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Builds board nodes and edges. Edit drafts overlay their file's node; new drafts get their own node; workflow steps get step nodes.
 * Edge state: "saved" (in file and draft), "added" (draft only), "changed" (link kind pending in a draft) or "removed" (file only, pending approval).
 */
export function buildFlow(state, model) {
	const positions = model?.positions ?? model ?? {};
	const steps = model?.steps ?? {};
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
	const nextRow = { agent: 0, skill: 0, draft: 0, step: 0 };
	for (const [name, step] of Object.entries(steps)) nodes.push(stepNode(name, step, positions[`step:${name}`] ?? null));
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
		for (const [field, type, targetKind] of [['agents', 'subagent', 'agent'], ['skills', 'skill', 'skill'], ['handoffs', 'handoff', 'step']]) {
			const now = node.fields[field] ?? [];
			const before = node.savedFields?.[field] ?? [];
			for (const name of [...new Set([...before, ...now])]) {
				const to = byName.get(`${targetKind}:${name}`);
				if (!to) {
					if (now.includes(name)) node.missing.push(`${targetKind} ${name}`);
					continue;
				}
				let edgeState = now.includes(name) ? (before.includes(name) ? 'saved' : 'added') : 'removed';
				const edge = { id: `${node.id}>${to}`, from: node.id, to, type, state: edgeState, writtenToFile: type === 'skill' };
				if (type === 'subagent') {
					const link = (edgeState === 'removed' ? node.savedFields?.links : node.fields.links)?.[name] ?? { kind: 'next' };
					if (edgeState === 'saved' && !sameLink(node.fields.links?.[name], node.savedFields?.links?.[name])) edgeState = edge.state = 'changed';
					Object.assign(edge, { kind: link.kind, maxLoops: link.maxLoops ?? null, condition: link.condition ?? '', back: BACK_LINK_KINDS.includes(link.kind) });
				}
				// Delegation and hand-off links are Canvas metadata (plus generated guidance); skill links are written as `skills:`.
				edges.push(edge);
			}
		}
	}
	for (const node of nodes.filter(entry => entry.kind === 'step')) {
		node.missing = [];
		for (const ref of node.next) {
			const to = byName.get(ref);
			if (!to) {
				node.missing.push(ref.replace(':', ' '));
				continue;
			}
			edges.push({ id: `${node.id}>${to}`, from: node.id, to, type: 'step', state: 'saved', writtenToFile: false, kind: 'next', back: false });
		}
	}
	for (const node of nodes) delete node.savedFields;
	return { nodes, edges };
}
