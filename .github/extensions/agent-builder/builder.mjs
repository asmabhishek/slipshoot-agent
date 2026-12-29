// Builder service shared by canvas actions and the HTTP UI: drafts -> review -> approve -> repo files + roster.
import crypto from 'node:crypto';
import path from 'node:path';
import {
	COPILOT_HARNESS,
	SDLC_IDS,
	addDiagnostic,
	contractError,
	defaultBody,
	estimateTokens,
	itemRelativePath,
	lineDiff,
	renderItemFile,
	renderRoster,
	suggestName,
	validateFields,
} from './contract.mjs';
import { hashText, scanHarness, syncRoster, validationContext, writeItem } from './catalog.mjs';
import { createDraftStore } from './drafts.mjs';
import { DRAFT_NODE_ID, ITEM_NODE_ID, buildFlow, layoutPathFor, readCanvasModel, readPosition, updateCanvasModel } from './flow.mjs';

const LIMITS = { name: 64, description: 4000, body: 60000, list: 50, listItem: 200 };
const DEFAULT_AGENT_TOOLS = ['read', 'search', 'edit'];

function inputError(message) {
	return contractError('INVALID_INPUT', message);
}

function readKind(value) {
	if (value !== 'agent' && value !== 'skill') throw inputError('kind must be "agent" or "skill".');
	return value;
}

function readString(input, key, max, { required = false } = {}) {
	const value = input[key];
	if (value === undefined || value === null) {
		if (required) throw inputError(`${key} is required.`);
		return undefined;
	}
	if (typeof value !== 'string') throw inputError(`${key} must be a string.`);
	if (value.length > max) throw inputError(`${key} must be at most ${max} characters.`);
	if (required && !value.trim()) throw inputError(`${key} must not be empty.`);
	return value;
}

function readList(input, key) {
	const value = input[key];
	if (value === undefined) return undefined;
	const list = typeof value === 'string' ? value.split(',') : value;
	if (!Array.isArray(list) || list.length > LIMITS.list) throw inputError(`${key} must be a list of at most ${LIMITS.list} strings.`);
	const out = [];
	for (const item of list) {
		if (typeof item !== 'string' || item.length > LIMITS.listItem) throw inputError(`${key} must contain short strings.`);
		const trimmed = item.trim();
		if (trimmed && !out.includes(trimmed)) out.push(trimmed);
	}
	return out;
}

function readBoolean(input, key) {
	const value = input[key];
	if (value === undefined) return undefined;
	if (typeof value !== 'boolean') throw inputError(`${key} must be true or false.`);
	return value;
}

/** Applies validated, provided input fields on top of existing draft fields. */
function mergeFields(kind, base, input) {
	const next = { ...base };
	const name = readString(input, 'name', LIMITS.name);
	if (name !== undefined) next.name = name.trim();
	const description = readString(input, 'description', LIMITS.description);
	if (description !== undefined) next.description = description.trim();
	const body = readString(input, 'body', LIMITS.body);
	if (body !== undefined) next.body = body;
	const sdlc = readList(input, 'sdlc');
	if (sdlc !== undefined) {
		const lowered = sdlc.map(stage => stage.toLowerCase());
		const bad = lowered.filter(stage => !SDLC_IDS.includes(stage));
		if (bad.length > 0) throw inputError(`Unknown AI SDLC stage(s): ${bad.join(', ')}. Use: ${SDLC_IDS.join(', ')}.`);
		next.sdlc = lowered;
	}
	const userInvocable = readBoolean(input, 'userInvocable');
	if (userInvocable !== undefined) next.userInvocable = userInvocable;
	const modelInvocable = readBoolean(input, 'modelInvocable');
	if (modelInvocable !== undefined) next.modelInvocable = modelInvocable;
	if (kind === 'agent') {
		const model = readList(input, 'model');
		if (model !== undefined) next.model = model;
		const skills = readList(input, 'skills');
		if (skills !== undefined) next.skills = skills;
		const agents = readList(input, 'agents');
		if (agents !== undefined) next.agents = agents;
		if (input.tools === null) next.tools = null;
		else {
			const tools = readList(input, 'tools');
			if (tools !== undefined) next.tools = tools;
		}
	} else if (['model', 'skills', 'agents', 'tools'].some(key => (readList(input, key) ?? []).length > 0)) {
		throw inputError('Skills do not take model, skills, agents or tools.');
	}
	return next;
}

function sameFields(a, b) {
	const keys = ['name', 'description', 'model', 'tools', 'skills', 'agents', 'userInvocable', 'modelInvocable', 'sdlc', 'body'];
	return keys.every(key => JSON.stringify(a[key] ?? (key === 'agents' ? [] : null)) === JSON.stringify(b[key] ?? (key === 'agents' ? [] : null)));
}

export function createBuilder({ root, draftsPath, layoutPath = layoutPathFor(root) }) {
	const store = createDraftStore(root, draftsPath);

	/** Reads the Canvas model (positions + intended delegations) and scans the harness with those delegations applied. */
	async function scan() {
		let model = { positions: {}, delegations: {} };
		let flowError = null;
		try {
			model = await readCanvasModel(layoutPath);
		} catch (error) {
			flowError = error.message;
		}
		const harness = await scanHarness(root, { delegations: model.delegations });
		return Object.assign(harness, { canvasModel: model, flowError });
	}

	const sourceItem = (draft, harness) =>
		draft.sourcePath ? [...harness.agents, ...harness.skills].find(item => path.resolve(item.path) === path.resolve(draft.sourcePath)) ?? null : null;

	function describeDraft(draft, harness, allDrafts = []) {
		const source = sourceItem(draft, harness);
		const context = validationContext(harness.agents, harness.skills, harness.models);
		const twin = draft.sourcePath ? null : allDrafts.find(other => other.id !== draft.id && !other.sourcePath && other.kind === draft.kind && other.fields.name === draft.fields.name);
		const validation = validateFields(draft.kind, draft.fields, {
			...context,
			delegatedBy: draft.kind === 'agent' ? context.delegatedBy[draft.fields.name] : undefined,
			frontmatterKeys: source?.frontmatterKeys,
			duplicateOf: twin ? `draft "${twin.fields.name}"` : undefined,
			exporting: true,
		});
		const describeAgent = name =>
			harness.agents.find(agent => agent.fields.name === name)?.fields.description
			?? allDrafts.find(other => other.kind === 'agent' && other.fields.name === name)?.fields.description
			?? '';
		let preview = '';
		try {
			preview = renderItemFile(draft.kind, draft.fields, draft.originalFrontmatter ?? '', { describeAgent });
		} catch (error) {
			addDiagnostic(validation, 'error', 'frontmatter', error.message, 'Edit this file by hand.');
		}
		const targetRel = itemRelativePath(draft.kind, draft.fields.name);
		const targetExists = [...harness.agents, ...harness.skills].some(item => item.relPath === targetRel);
		if (!draft.sourcePath && targetExists) addDiagnostic(validation, 'error', 'name', `${targetRel} already exists.`, 'Choose another name, or edit the existing item.');
		if (draft.sourcePath && path.resolve(draft.sourcePath) !== path.resolve(root, targetRel)) {
			addDiagnostic(validation, 'error', 'name', 'Renaming is not supported; keep the original name.', `Set the name back to "${source?.fields.name ?? ''}".`);
		}
		const currentText = source?.text ?? '';
		const delegationsBefore = draft.kind === 'agent' ? (harness.canvasModel?.delegations?.[draft.fields.name] ?? null) : null;
		const delegationsAfter = draft.kind === 'agent' ? [...(draft.fields.agents ?? [])] : null;
		const canvasChanges = draft.kind === 'agent' && JSON.stringify(delegationsBefore ?? []) !== JSON.stringify(delegationsAfter)
			? { delegations: { agent: draft.fields.name, before: delegationsBefore ?? [], after: delegationsAfter, legacyFrontmatter: source?.legacyAgents ?? [] } }
			: null;
		const catalogAfter = {
			agents: draft.kind === 'agent' ? [...harness.agents.filter(item => item !== source), { fields: draft.fields }] : harness.agents,
			skills: draft.kind === 'skill' ? [...harness.skills.filter(item => item !== source), { fields: draft.fields }] : harness.skills,
		};
		const rosterAfter = renderRoster(catalogAfter);
		const rosterBefore = harness.roster.current ?? '';
		const own = estimateTokens(preview);
		const skillParts = draft.kind === 'agent'
			? draft.fields.skills.map(name => ({ label: `Skill ${name} (SKILL.md, loaded with this agent)`, tokens: estimateTokens(harness.skills.find(skill => skill.fields.name === name)?.text ?? '') }))
			: [];
		const skillTokens = skillParts.reduce((sum, part) => sum + part.tokens, 0);
		const parts = [
			...(draft.kind === 'agent'
				? [
					{ label: 'AGENTS.md (always loaded)', tokens: harness.estimates.base.agentsMd },
					{ label: 'Auto-load skill descriptions (always loaded)', tokens: harness.estimates.base.skillCatalog },
				]
				: []),
			{ label: `This ${draft.kind} file (frontmatter + instructions${draft.fields.agents?.length ? ' + delegation guidance' : ''})`, tokens: own },
			...skillParts,
		];
		return {
			...draft,
			targetPath: targetRel,
			preview,
			previewHash: hashText(`${preview}\u0000${JSON.stringify(delegationsAfter)}`),
			fileState: !draft.sourcePath ? 'new' : currentText.replace(/\r\n/g, '\n') === preview ? 'unchanged' : 'changed',
			diff: lineDiff(currentText, preview),
			canvasChanges,
			rosterDiff: rosterAfter === rosterBefore ? null : lineDiff(rosterBefore, rosterAfter),
			validation,
			estimate: { own, skills: skillTokens, total: (draft.kind === 'agent' ? harness.estimates.base.total : 0) + own + skillTokens, parts, method: harness.estimates.method },
		};
	}

	async function describeAll(harness) {
		const all = await store.list();
		return all.map(draft => describeDraft(draft, harness, all));
	}

	async function describeOne(draft, harness) {
		return describeDraft(draft, harness, await store.list());
	}

	async function getState() {
		const harness = await scan();
		const drafts = await describeAll(harness);
		const { canvasModel, flowError, ...rest } = harness;
		const roster = { ...rest.roster, diff: rest.roster.inSync ? null : lineDiff(rest.roster.current ?? '', rest.roster.expected) };
		const state = { ...rest, roster, drafts, draftsPath: store.filePath, harness: harnessInfo(), delegations: canvasModel.delegations };
		return { ...state, flow: { ...buildFlow(state, canvasModel.positions), error: flowError } };
	}

	async function uniqueName(kind, desired, harness) {
		const items = kind === 'agent' ? harness.agents : harness.skills;
		const drafts = (await store.list()).filter(draft => draft.kind === kind && !draft.sourcePath);
		const taken = new Set([...items.map(item => item.fields.name), ...drafts.map(draft => draft.fields.name)]);
		if (!taken.has(desired)) return desired;
		for (let index = 2; ; index++) {
			const candidate = `${desired.slice(0, 60)}-${index}`;
			if (!taken.has(candidate)) return candidate;
		}
	}

	async function createDraft(input) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const kind = readKind(input.kind);
		const description = readString(input, 'description', LIMITS.description, { required: true }).trim();
		const harness = await scan();
		const requested = readString(input, 'name', LIMITS.name)?.trim();
		const name = requested || (await uniqueName(kind, suggestName(description), harness));
		const base = {
			name,
			description,
			model: [],
			tools: kind === 'agent' ? [...DEFAULT_AGENT_TOOLS] : null,
			skills: [],
			agents: [],
			userInvocable: true,
			modelInvocable: true,
			sdlc: [],
			body: '',
		};
		const fields = mergeFields(kind, base, { ...input, name: undefined, description: undefined });
		fields.name = name;
		if (!fields.body.trim()) fields.body = defaultBody(kind, name, description);
		const now = new Date().toISOString();
		const draft = { id: crypto.randomUUID(), kind, sourcePath: null, sourceHash: null, originalFrontmatter: '', fields, createdAt: now, updatedAt: now };
		if (input.position !== undefined) draft.position = readPosition(input.position);
		await store.put(draft);
		return describeOne(draft, await scan());
	}

	async function requireDraft(id) {
		if (typeof id !== 'string' || !id) throw inputError('draftId is required.');
		const draft = await store.get(id);
		if (!draft) throw contractError('DRAFT_NOT_FOUND', `No draft "${id}". It may have been approved or discarded.`);
		return draft;
	}

	async function updateDraft(id, input) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const draft = await requireDraft(id);
		if (input.kind !== undefined && input.kind !== draft.kind) throw inputError('kind cannot change; create a new draft instead.');
		const fields = mergeFields(draft.kind, draft.fields, input);
		const next = { ...draft, fields, updatedAt: new Date().toISOString() };
		await store.put(next);
		return describeOne(next, await scan());
	}

	async function editItem(input) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const kind = readKind(input.kind);
		const name = readString(input, 'name', LIMITS.name, { required: true }).trim();
		const harness = await scan();
		const item = (kind === 'agent' ? harness.agents : harness.skills).find(entry => entry.fields.name === name || entry.baseName === name);
		if (!item) throw contractError('ITEM_NOT_FOUND', `No ${kind} named "${name}".`);
		if (item.complex) {
			throw contractError('UNSUPPORTED_FRONTMATTER', `${item.relPath} has frontmatter the builder cannot rewrite safely. Edit it by hand.`);
		}
		const existing = (await store.list()).find(draft => draft.sourcePath && path.resolve(draft.sourcePath) === path.resolve(item.path));
		if (existing && existing.sourceHash === item.hash) return describeOne(existing, harness);
		const now = new Date().toISOString();
		const draft = {
			id: existing?.id ?? crypto.randomUUID(),
			kind,
			sourcePath: item.path,
			sourceHash: item.hash,
			originalFrontmatter: item.frontmatterRaw,
			fields: structuredClone(item.fields),
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		await store.put(draft);
		return describeOne(draft, harness);
	}

	/**
	 * Writes the reviewed file, stores intended delegations in the Canvas model and regenerates the roster.
	 * Pass the previewHash the user reviewed; a mismatch means the draft or repo changed since the diff was shown.
	 */
	async function approveDraft(id, input = {}) {
		const draft = await requireDraft(id);
		const harness = await scan();
		const described = await describeOne(draft, harness);
		if (described.validation.errors.length > 0) {
			throw contractError('VALIDATION_FAILED', `Fix before approving: ${described.validation.errors.join(' ')}`);
		}
		if (input?.previewHash !== undefined && input.previewHash !== described.previewHash) {
			throw contractError('STALE_PREVIEW', 'The draft or the repo changed since this diff was shown. Review the new diff and sync again.');
		}
		if (harness.flowError && draft.kind === 'agent') throw contractError('CORRUPT_LAYOUT', harness.flowError);
		const describeAgent = name => harness.agents.find(agent => agent.fields.name === name)?.fields.description ?? '';
		const written = await writeItem(root, draft, { describeAgent });
		await store.remove(id);
		const positions = draft.position && !draft.sourcePath ? { [`${draft.kind}:${draft.fields.name}`]: draft.position } : {};
		const delegations = described.canvasChanges ? { [draft.fields.name]: described.canvasChanges.delegations.after } : {};
		const canvasChanged = Object.keys(positions).length > 0 || Object.keys(delegations).length > 0;
		if (canvasChanged) await updateCanvasModel(layoutPath, { positions, delegations });
		const rosterChanged = await syncRoster(root, await scan());
		return { written: written.relPath, canvasChanged, rosterChanged, warnings: described.validation.warnings };
	}

	async function discardDraft(id) {
		await requireDraft(id);
		await store.remove(id);
		return { discarded: id };
	}

	function harnessInfo() {
		return {
			id: COPILOT_HARNESS.id,
			label: COPILOT_HARNESS.label,
			agentKeys: COPILOT_HARNESS.agentKeys,
			skillKeys: COPILOT_HARNESS.skillKeys,
			delegation: 'Delegation links are Canvas metadata (flow-layout.json). They are written as guidance in the agent body, never as agents: frontmatter, and Copilot does not enforce them.',
		};
	}

	async function getCatalog(input = {}) {
		const kind = input.kind === undefined ? undefined : readKind(input.kind);
		const stage = input.sdlc === undefined ? undefined : String(input.sdlc).toLowerCase();
		if (stage !== undefined && !SDLC_IDS.includes(stage)) throw inputError(`sdlc must be one of: ${SDLC_IDS.join(', ')}.`);
		const state = await getState();
		const keep = item => (!kind || item.kind === kind) && (!stage || item.fields.sdlc.includes(stage));
		const summarize = item => ({
			kind: item.kind,
			name: item.fields.name,
			path: item.relPath,
			description: item.fields.description,
			model: item.fields.model,
			tools: item.fields.tools,
			skills: item.fields.skills,
			agents: item.fields.agents,
			userInvocable: item.fields.userInvocable,
			modelInvocable: item.fields.modelInvocable,
			sdlc: item.fields.sdlc,
			editable: !item.complex,
			errors: item.validation.errors,
			warnings: item.validation.warnings,
			diagnostics: item.validation.diagnostics,
		});
		return {
			agents: state.agents.filter(keep).map(summarize),
			skills: state.skills.filter(keep).map(summarize),
			drafts: state.drafts.map(draft => ({
				draftId: draft.id,
				kind: draft.kind,
				name: draft.fields.name,
				editing: draft.sourcePath ? draft.targetPath : null,
				errors: draft.validation.errors,
				warnings: draft.validation.warnings,
				diagnostics: draft.validation.diagnostics,
				estimatedTokens: draft.estimate,
			})),
			models: state.models,
			sdlcStages: SDLC_IDS,
			harness: state.harness,
			delegations: state.delegations,
			roster: { present: state.roster.present, inSync: state.roster.inSync },
			tokenEstimates: state.estimates,
		};
	}

	async function syncRosterNow() {
		return { rosterChanged: await syncRoster(root, await scan()) };
	}

	function readNodeId(input, key) {
		const value = readString(input, key, 120, { required: true }).trim();
		if (!ITEM_NODE_ID.test(value) && !DRAFT_NODE_ID.test(value)) throw inputError(`${key} must be a node id such as "agent:<name>", "skill:<name>" or "draft:<id>".`);
		return value;
	}

	async function resolveTarget(nodeId, harness) {
		const draftMatch = DRAFT_NODE_ID.exec(nodeId);
		if (draftMatch) {
			const draft = await requireDraft(draftMatch[1]);
			if (draft.sourcePath) throw inputError(`Use "${draft.kind}:${draft.fields.name}" for an item being edited.`);
			return { kind: draft.kind, name: draft.fields.name };
		}
		const [, kind, name] = ITEM_NODE_ID.exec(nodeId);
		if (!(kind === 'agent' ? harness.agents : harness.skills).some(item => item.fields.name === name)) {
			throw contractError('ITEM_NOT_FOUND', `No ${kind} named "${name}".`);
		}
		return { kind, name };
	}

	/** Returns the draft that holds the source agent's pending changes, opening an edit draft when needed. */
	async function sourceDraft(nodeId) {
		const draftMatch = DRAFT_NODE_ID.exec(nodeId);
		if (draftMatch) {
			const draft = await requireDraft(draftMatch[1]);
			if (draft.kind !== 'agent') throw inputError('Only agents can call subagents or load skills. Drag from an agent.');
			return draft;
		}
		const [, kind, name] = ITEM_NODE_ID.exec(nodeId);
		if (kind !== 'agent') throw inputError('Only agents can call subagents or load skills. Drag from an agent.');
		const opened = await editItem({ kind, name });
		return requireDraft(opened.id);
	}

	/** Saves a wiring change; an edit draft that no longer differs from its file is dropped. */
	async function saveWiring(draft, harness) {
		const next = { ...draft, updatedAt: new Date().toISOString() };
		if (draft.sourcePath) {
			const item = harness.agents.find(entry => path.resolve(entry.path) === path.resolve(draft.sourcePath));
			if (item && sameFields(item.fields, draft.fields)) {
				await store.remove(draft.id);
				return { draftId: null, pending: false };
			}
		}
		await store.put(next);
		const described = await describeOne(next, harness);
		return { draftId: next.id, pending: true, errors: described.validation.errors, warnings: described.validation.warnings };
	}

	async function connectNodes(input, connect) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const from = readNodeId(input, 'from');
		const to = readNodeId(input, 'to');
		if (from === to) throw inputError('An agent cannot call itself.');
		const harness = await scan();
		const target = await resolveTarget(to, harness);
		const draft = await sourceDraft(from);
		if (target.kind === 'agent' && target.name === draft.fields.name) throw inputError('An agent cannot call itself.');
		const field = target.kind === 'agent' ? 'agents' : 'skills';
		const fields = { ...draft.fields, [field]: [...(draft.fields[field] ?? [])] };
		if (connect) {
			if (!fields[field].includes(target.name)) fields[field].push(target.name);
			if (field === 'agents' && fields.tools !== null && !fields.tools.some(tool => ['agent', '*'].includes(tool.toLowerCase()))) {
				fields.tools = [...fields.tools, 'agent'];
			}
		} else {
			fields[field] = fields[field].filter(name => name !== target.name);
			const original = draft.sourcePath ? harness.agents.find(entry => path.resolve(entry.path) === path.resolve(draft.sourcePath)) : null;
			if (field === 'agents' && fields.agents.length === 0 && original && Array.isArray(fields.tools) && Array.isArray(original.fields.tools)
				&& !original.fields.tools.includes('agent')) {
				fields.tools = fields.tools.filter(tool => tool !== 'agent');
			}
		}
		const result = await saveWiring({ ...draft, fields }, harness);
		const link = target.kind === 'agent' ? 'subagent' : 'skill';
		const note = link === 'subagent'
			? 'Delegation is Canvas metadata plus generated guidance in the agent body; Copilot does not enforce it (no agents: frontmatter).'
			: 'Written as skills: in the agent file.';
		return { from, to, link, note, ...result };
	}

	async function setPosition(input) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const id = readNodeId(input, 'id');
		const position = readPosition(input);
		const draftMatch = DRAFT_NODE_ID.exec(id);
		if (draftMatch) {
			const draft = await requireDraft(draftMatch[1]);
			await store.put({ ...draft, position });
		} else {
			await updateCanvasModel(layoutPath, { positions: { [id]: position } });
		}
		return { id, ...position };
	}

	/** Saves many board positions at once (auto-layout). */
	async function setPositions(input) {
		if (!input || typeof input !== 'object' || !input.positions || typeof input.positions !== 'object') throw inputError('positions must be an object.');
		const entries = Object.entries(input.positions);
		if (entries.length > 500) throw inputError('Too many positions.');
		const items = {};
		for (const [id, value] of entries) {
			if (!ITEM_NODE_ID.test(id) && !DRAFT_NODE_ID.test(id)) throw inputError(`Unknown board node "${id}".`);
			const position = readPosition(value);
			const draftMatch = DRAFT_NODE_ID.exec(id);
			if (draftMatch) {
				const draft = await store.get(draftMatch[1]);
				if (draft) await store.put({ ...draft, position });
			} else {
				items[id] = position;
			}
		}
		if (Object.keys(items).length > 0) await updateCanvasModel(layoutPath, { positions: items });
		return { saved: entries.length };
	}

	async function getFlow() {
		const { flow } = await getState();
		return {
			error: flow.error,
			nodes: flow.nodes.map(node => ({
				id: node.id,
				kind: node.kind,
				name: node.name,
				status: node.status,
				draftId: node.draftId,
				x: node.x,
				y: node.y,
				sdlc: node.fields.sdlc,
				model: node.fields.model,
				errors: node.errors,
				missing: node.missing ?? [],
			})),
			edges: flow.edges,
		};
	}

	return {
		getState,
		getCatalog,
		createDraft,
		updateDraft,
		editItem,
		approveDraft,
		discardDraft,
		syncRoster: syncRosterNow,
		getFlow,
		connect: input => connectNodes(input, true),
		disconnect: input => connectNodes(input, false),
		setPosition,
		setPositions,
	};
}
