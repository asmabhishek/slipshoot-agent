// Builder service shared by canvas actions and the HTTP UI: drafts -> review -> approve -> repo files + roster.
import crypto from 'node:crypto';
import path from 'node:path';
import {
	COPILOT_HARNESS,
	LINK_KINDS,
	MAX_LOOPS_LIMIT,
	SDLC_IDS,
	STEP_TYPES,
	addDiagnostic,
	checkTokenBudget,
	contractError,
	defaultBody,
	estimateTokens,
	itemRelativePath,
	lineDiff,
	renderItemFile,
	renderRoster,
	retitleBody,
	suggestName,
	validateFields,
} from './contract.mjs';
import { hashText, scanHarness, stepDescriber, syncRoster, validationContext, writeItem } from './catalog.mjs';
import { createDraftStore } from './drafts.mjs';
import { createMcpToolsStore, discoverMcpTools } from './mcp.mjs';
import {
	DRAFT_NODE_ID,
	ITEM_NODE_ID,
	STEP_NODE_ID,
	buildFlow,
	cleanContract,
	cleanLinks,
	layoutPathFor,
	readCanvasModel,
	readPosition,
	updateCanvasModel,
} from './flow.mjs';
import { analyzeWorkflow } from './workflow.mjs';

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
		if (input.links !== undefined) next.links = readLinks(input.links);
		const handoffs = readList(input, 'handoffs');
		if (handoffs !== undefined) next.handoffs = handoffs;
		if (input.contract !== undefined) next.contract = readContract(input.contract);
		const editScope = readList(input, 'editScope');
		if (editScope !== undefined) next.editScope = editScope;
	} else if (['model', 'skills', 'agents', 'tools', 'handoffs', 'editScope'].some(key => (readList(input, key) ?? []).length > 0) || input.links || input.contract) {
		throw inputError('Skills do not take model, skills, agents, tools, links, handoffs, contract or editScope.');
	}
	if (kind === 'agent' && next.links) next.links = Object.fromEntries(Object.entries(next.links).filter(([name]) => (next.agents ?? []).includes(name)));
	return next;
}

function readLinks(value) {
	if (value === null) return {};
	if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > LIMITS.list) throw inputError('links must be an object: delegate -> { kind, maxLoops?, condition? }.');
	const out = {};
	for (const [name, link] of Object.entries(value)) {
		if (link === null) continue;
		if (typeof link !== 'object' || !LINK_KINDS.includes(link.kind)) throw inputError(`links.${name}.kind must be one of: ${LINK_KINDS.join(', ')}.`);
		if (link.maxLoops !== undefined && link.maxLoops !== null && !(Number.isInteger(link.maxLoops) && link.maxLoops >= 1 && link.maxLoops <= MAX_LOOPS_LIMIT)) {
			throw inputError(`links.${name}.maxLoops must be a whole number from 1 to ${MAX_LOOPS_LIMIT}.`);
		}
		if (link.condition !== undefined && link.condition !== null && (typeof link.condition !== 'string' || link.condition.length > 200)) throw inputError(`links.${name}.condition must be a short string.`);
		out[name] = { kind: link.kind, maxLoops: link.maxLoops ?? undefined, condition: link.condition?.trim() || undefined };
	}
	return cleanLinks(out);
}

function readContract(value) {
	if (value === null) return null;
	if (typeof value !== 'object' || Array.isArray(value)) throw inputError('contract must be an object or null.');
	const out = {};
	for (const key of ['inputs', 'output', 'checks', 'stop']) {
		if (value[key] === undefined || value[key] === null) continue;
		if (typeof value[key] !== 'string' || value[key].length > 2000) throw inputError(`contract.${key} must be a string.`);
		out[key] = value[key];
	}
	for (const key of ['outputWords', 'tokenBudget']) {
		if (value[key] === undefined || value[key] === null || value[key] === '') continue;
		const number = Number(value[key]);
		if (!Number.isInteger(number) || number <= 0 || number > 1_000_000) throw inputError(`contract.${key} must be a positive whole number.`);
		out[key] = number;
	}
	return cleanContract(out);
}

const FIELD_DEFAULTS = { agents: [], links: {}, handoffs: [], contract: null, editScope: [] };

function sameFields(a, b) {
	const keys = ['name', 'description', 'model', 'tools', 'skills', 'agents', 'userInvocable', 'modelInvocable', 'sdlc', 'body', 'links', 'handoffs', 'contract', 'editScope'];
	const value = (fields, key) => JSON.stringify(fields[key] ?? FIELD_DEFAULTS[key] ?? null);
	return keys.every(key => value(a, key) === value(b, key));
}

const STEP_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function createBuilder({ root, draftsPath, layoutPath = layoutPathFor(root), mcpToolsPath }) {
	const store = createDraftStore(root, draftsPath);
	const mcpStore = createMcpToolsStore(root, mcpToolsPath);

	/** Reads the Canvas model (positions + intended delegations) and scans the harness with those delegations applied. */
	async function scan() {
		let model = { positions: {}, delegations: {}, links: {}, handoffs: {}, contracts: {}, steps: {} };
		let flowError = null;
		try {
			model = await readCanvasModel(layoutPath);
		} catch (error) {
			flowError = error.message;
		}
		const harness = await scanHarness(root, { canvasModel: model, mcpTools: await mcpStore.read() });
		return Object.assign(harness, { canvasModel: model, flowError });
	}

	const sourceItem = (draft, harness) =>
		draft.sourcePath ? [...harness.agents, ...harness.skills].find(item => path.resolve(item.path) === path.resolve(draft.sourcePath)) ?? null : null;

	function describeDraft(draft, harness, allDrafts = []) {
		const source = sourceItem(draft, harness);
		const context = validationContext(harness.agents, harness.skills, harness.models, { steps: harness.steps, mcpServers: harness.mcpServers, mcpTools: harness.mcpTools, hookScriptExists: harness.hookScriptExists });
		const twin = draft.sourcePath ? null : allDrafts.find(other => other.id !== draft.id && !other.sourcePath && other.kind === draft.kind && other.fields.name === draft.fields.name);
		const newDraftNames = kind => allDrafts.filter(other => other.id !== draft.id && !other.sourcePath && other.kind === kind).map(other => other.fields.name);
		const validation = validateFields(draft.kind, draft.fields, {
			...context,
			delegatedBy: draft.kind === 'agent' ? context.delegatedBy[draft.fields.name] : undefined,
			frontmatterKeys: source?.frontmatterKeys,
			duplicateOf: twin ? `draft "${twin.fields.name}"` : undefined,
			exporting: true,
			draftSkillNames: newDraftNames('skill'),
			draftAgentNames: newDraftNames('agent'),
		});
		const stale = Boolean(draft.sourcePath && (!source || source.hash !== draft.sourceHash));
		if (stale) {
			addDiagnostic(validation, 'error', 'conflict',
				`${itemRelativePath(draft.kind, draft.fields.name)} changed on disk after this draft was opened. Your draft was kept; syncing now could overwrite those changes.`,
				'Check the diff, then choose "Keep my draft over the new file" (your fields replace the file), or discard the draft and edit again.');
		}
		const describeAgent = name =>
			harness.agents.find(agent => agent.fields.name === name)?.fields.description
			?? allDrafts.find(other => other.kind === 'agent' && other.fields.name === name)?.fields.description
			?? '';
		let preview = '';
		const describeStep = stepDescriber(harness.steps);
		try {
			preview = renderItemFile(draft.kind, draft.fields, draft.originalFrontmatter ?? '', { describeAgent, describeStep });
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
		const canvasChanges = {};
		if (draft.kind === 'agent' && JSON.stringify(delegationsBefore ?? []) !== JSON.stringify(delegationsAfter)) {
			canvasChanges.delegations = { agent: draft.fields.name, before: delegationsBefore ?? [], after: delegationsAfter, legacyFrontmatter: source?.legacyAgents ?? [] };
		}
		if (draft.kind === 'agent') {
			const model = harness.canvasModel ?? {};
			const linksBefore = Object.fromEntries(Object.entries(model.links ?? {}).filter(([id]) => id.split('>')[0] === draft.fields.name).map(([id, link]) => [id.split('>')[1], link]));
			const linksAfter = cleanLinks(draft.fields.links);
			if (JSON.stringify(linksBefore) !== JSON.stringify(linksAfter)) canvasChanges.links = { agent: draft.fields.name, before: linksBefore, after: linksAfter };
			const handoffsBefore = model.handoffs?.[draft.fields.name] ?? [];
			const handoffsAfter = [...(draft.fields.handoffs ?? [])];
			if (JSON.stringify(handoffsBefore) !== JSON.stringify(handoffsAfter)) canvasChanges.handoffs = { agent: draft.fields.name, before: handoffsBefore, after: handoffsAfter };
			const contractBefore = model.contracts?.[draft.fields.name] ?? null;
			const contractAfter = cleanContract(draft.fields.contract);
			if (JSON.stringify(contractBefore) !== JSON.stringify(contractAfter)) canvasChanges.contract = { agent: draft.fields.name, before: contractBefore, after: contractAfter };
		}
		if (draft.position && !draft.sourcePath) {
			const id = `${draft.kind}:${draft.fields.name}`;
			canvasChanges.position = { from: `draft:${draft.id}`, id, before: harness.canvasModel?.positions?.[id] ?? null, after: { x: draft.position.x, y: draft.position.y } };
		}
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
		const total = (draft.kind === 'agent' ? harness.estimates.base.total : 0) + own + skillTokens;
		if (draft.kind === 'agent') checkTokenBudget(validation, draft.fields.contract, total);
		const workflowHash = JSON.stringify([canvasChanges.links ?? null, canvasChanges.handoffs ?? null, canvasChanges.contract ?? null]);
		return {
			...draft,
			targetPath: targetRel,
			preview,
			previewHash: hashText(`${preview}\u0000${JSON.stringify(delegationsAfter)}\u0000${JSON.stringify(canvasChanges.position ?? null)}\u0000${workflowHash}\u0000${stale}`),
			fileState: !draft.sourcePath ? 'new' : currentText.replace(/\r\n/g, '\n') === preview ? 'unchanged' : 'changed',
			diff: lineDiff(currentText, preview),
			canvasChanges: Object.keys(canvasChanges).length > 0 ? canvasChanges : null,
			stale,
			rosterDiff: rosterAfter === rosterBefore ? null : lineDiff(rosterBefore, rosterAfter),
			validation,
			estimate: { own, skills: skillTokens, total, budget: draft.fields.contract?.tokenBudget ?? null, parts, method: harness.estimates.method },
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
		const state = {
			...rest,
			roster,
			drafts,
			draftsPath: store.filePath,
			harness: harnessInfo(),
			delegations: canvasModel.delegations,
			steps: canvasModel.steps,
			linkKinds: LINK_KINDS,
			stepTypes: STEP_TYPES,
		};
		const flow = buildFlow(state, canvasModel);
		// Workflow checks run on the board as shown, so pending drafts are included.
		const workflow = analyzeWorkflow({
			agents: flow.nodes
				.filter(node => node.kind === 'agent' && node.status !== 'new')
				.map(node => ({ name: node.name, tools: node.fields.tools, delegates: node.fields.agents ?? [], links: node.fields.links ?? {}, handoffs: node.fields.handoffs ?? [] })),
			steps: canvasModel.steps,
		});
		return { ...state, workflow, flow: { ...flow, error: flowError } };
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
		const name = requested || (await uniqueName(kind, suggestName(description, kind), harness));
		const base = {
			name,
			description,
			model: [],
			tools: kind === 'agent' ? [...DEFAULT_AGENT_TOOLS] : null,
			skills: [],
			agents: [],
			links: {},
			handoffs: [],
			contract: null,
			editScope: [],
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
		if (fields.name !== draft.fields.name) fields.body = retitleBody(draft.kind, fields.body, draft.fields.name, fields.name);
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
		if (existing) {
			// Never replace pending edits with the file: keep the draft and report the conflict, unless the user chose to keep it over the new file.
			if (input.rebase !== true) return describeOne(existing, harness);
			const rebased = { ...existing, sourceHash: item.hash, originalFrontmatter: item.frontmatterRaw, updatedAt: new Date().toISOString() };
			await store.put(rebased);
			return describeOne(rebased, harness);
		}
		const now = new Date().toISOString();
		const draft = {
			id: crypto.randomUUID(),
			kind,
			sourcePath: item.path,
			sourceHash: item.hash,
			originalFrontmatter: item.frontmatterRaw,
			fields: structuredClone(item.fields),
			createdAt: now,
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
		if (described.stale) {
			throw contractError('CONFLICT', `${draft.targetPath} changed on disk after this draft was opened. Keep your draft over the new file (edit_item with rebase) or discard it.`);
		}
		if (described.validation.errors.length > 0) {
			throw contractError('VALIDATION_FAILED', `Fix before approving: ${described.validation.errors.join(' ')}`);
		}
		if (input?.previewHash !== undefined && input.previewHash !== described.previewHash) {
			throw contractError('STALE_PREVIEW', 'The draft or the repo changed since this diff was shown. Review the new diff and sync again.');
		}
		if (harness.flowError && draft.kind === 'agent') throw contractError('CORRUPT_LAYOUT', harness.flowError);
		const describeAgent = name => harness.agents.find(agent => agent.fields.name === name)?.fields.description ?? '';
		const written = await writeItem(root, draft, { describeAgent, describeStep: stepDescriber(harness.steps) });
		await store.remove(id);
		const changes = described.canvasChanges ?? {};
		const name = draft.fields.name;
		const update = {
			positions: changes.position ? { [changes.position.id]: changes.position.after } : {},
			delegations: changes.delegations ? { [name]: changes.delegations.after } : {},
			links: changes.links || changes.delegations ? { [name]: cleanLinks(draft.fields.links) } : {},
			handoffs: changes.handoffs ? { [name]: changes.handoffs.after } : {},
			contracts: changes.contract ? { [name]: changes.contract.after } : {},
		};
		const canvasChanged = Object.values(update).some(entry => Object.keys(entry).length > 0);
		if (canvasChanged) await updateCanvasModel(layoutPath, update);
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
			links: item.fields.links,
			handoffs: item.fields.handoffs,
			contract: item.fields.contract,
			editScope: item.fields.editScope,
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
			steps: state.steps,
			workflow: { order: state.workflow.order, diagnostics: state.workflow.diagnostics },
			mcpServers: state.mcpServers,
			mcpTools: state.mcpTools,
			roster: { present: state.roster.present, inSync: state.roster.inSync },
			tokenEstimates: state.estimates,
		};
	}

	/** Starts the configured MCP servers (all, or the named ones), lists their tools and caches the names for this user. */
	async function discoverMcp({ servers, timeoutMs } = {}) {
		if (servers !== undefined && (!Array.isArray(servers) || servers.some(name => typeof name !== 'string'))) throw contractError('INVALID_INPUT', 'servers must be a list of server names.');
		if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000)) throw contractError('INVALID_INPUT', 'timeoutMs must be a whole number from 1000 to 120000.');
		const results = await discoverMcpTools(root, { servers, timeoutMs });
		if (Object.keys(results).length === 0) throw contractError('INVALID_INPUT', 'No MCP servers in .vscode/mcp.json to discover.');
		await mcpStore.merge(results);
		return {
			servers: Object.fromEntries(Object.entries(results).map(([name, entry]) => [name, { ...entry, tools: entry.tools.map(tool => `${name}/${tool}`) }])),
			cachedIn: mcpStore.filePath,
		};
	}

	async function syncRosterNow() {
		return { rosterChanged: await syncRoster(root, await scan()) };
	}

	function readNodeId(input, key) {
		const value = readString(input, key, 120, { required: true }).trim();
		if (!ITEM_NODE_ID.test(value) && !DRAFT_NODE_ID.test(value) && !STEP_NODE_ID.test(value)) {
			throw inputError(`${key} must be a node id such as "agent:<name>", "skill:<name>", "step:<name>" or "draft:<id>".`);
		}
		return value;
	}

	function readLinkInput(input) {
		const kind = input.kind ?? 'next';
		if (!LINK_KINDS.includes(kind)) throw inputError(`kind must be one of: ${LINK_KINDS.join(', ')}.`);
		const link = readLinks({ target: { kind, maxLoops: input.maxLoops ?? undefined, condition: input.condition ?? undefined } });
		return link.target ?? null;
	}

	async function resolveTarget(nodeId, harness) {
		const stepMatch = STEP_NODE_ID.exec(nodeId);
		if (stepMatch) {
			if (!Object.hasOwn(harness.steps ?? {}, stepMatch[1])) throw contractError('ITEM_NOT_FOUND', `No workflow step named "${stepMatch[1]}".`);
			return { kind: 'step', name: stepMatch[1] };
		}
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
		if (STEP_NODE_ID.test(from)) return connectFromStep(from, to, target, connect, harness);
		const draft = await sourceDraft(from);
		if (target.kind === 'agent' && target.name === draft.fields.name) throw inputError('An agent cannot call itself.');
		const field = { agent: 'agents', skill: 'skills', step: 'handoffs' }[target.kind];
		const fields = { ...draft.fields, [field]: [...(draft.fields[field] ?? [])], links: { ...(draft.fields.links ?? {}) } };
		if (connect) {
			if (!fields[field].includes(target.name)) fields[field].push(target.name);
			if (field === 'agents' && fields.tools !== null && !fields.tools.some(tool => ['agent', '*'].includes(tool.toLowerCase()))) {
				fields.tools = [...fields.tools, 'agent'];
			}
			if (field === 'agents') {
				const link = readLinkInput(input);
				if (link) fields.links[target.name] = link;
				else delete fields.links[target.name];
			}
		} else {
			fields[field] = fields[field].filter(name => name !== target.name);
			if (field === 'agents') delete fields.links[target.name];
			const original = draft.sourcePath ? harness.agents.find(entry => path.resolve(entry.path) === path.resolve(draft.sourcePath)) : null;
			if (field === 'agents' && fields.agents.length === 0 && original && Array.isArray(fields.tools) && Array.isArray(original.fields.tools)
				&& !original.fields.tools.includes('agent')) {
				fields.tools = fields.tools.filter(tool => tool !== 'agent');
			}
		}
		const result = await saveWiring({ ...draft, fields }, harness);
		const link = { agent: 'subagent', skill: 'skill', step: 'handoff' }[target.kind];
		const note = {
			subagent: 'Delegation is Canvas metadata plus generated guidance in the agent body; Copilot does not enforce it (no agents: frontmatter).',
			skill: 'Written as skills: in the agent file.',
			handoff: 'Hand-off to a workflow step is Canvas metadata plus a generated "Hand-off" section in the agent body.',
		}[link];
		return { from, to, link, kind: link === 'subagent' && connect ? (fields.links[target.name]?.kind ?? 'next') : undefined, note, ...result };
	}

	/** Step wiring is saved straight to the Canvas model: steps have no file and no draft. */
	async function connectFromStep(from, to, target, connect, harness) {
		const name = STEP_NODE_ID.exec(from)[1];
		const step = harness.steps?.[name];
		if (!step) throw contractError('ITEM_NOT_FOUND', `No workflow step named "${name}".`);
		if (harness.flowError) throw contractError('CORRUPT_LAYOUT', harness.flowError);
		if (target.kind === 'skill') throw inputError('A workflow step can lead to an agent or another step, not a skill.');
		if (DRAFT_NODE_ID.test(to)) throw inputError('Sync the new agent first, then connect the step to it.');
		const ref = `${target.kind}:${target.name}`;
		const next = (step.next ?? []).filter(entry => entry !== ref);
		if (connect) next.push(ref);
		const { next: _drop, ...rest } = step;
		await updateCanvasModel(layoutPath, { steps: { [name]: next.length > 0 ? { ...rest, next } : rest } });
		return { from, to, link: 'step', note: 'Saved to the Canvas model (flow-layout.json).', draftId: null, pending: false };
	}

	/** Creates or updates a workflow step (start, human gate, pipeline). Saved straight to the Canvas model. */
	async function upsertStep(input) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const name = readString(input, 'name', LIMITS.name, { required: true }).trim();
		if (!STEP_NAME.test(name)) throw inputError('name must use lowercase letters, digits and single hyphens.');
		const harness = await scan();
		if (harness.flowError) throw contractError('CORRUPT_LAYOUT', harness.flowError);
		const existing = harness.steps?.[name];
		const type = input.type ?? existing?.type;
		if (!STEP_TYPES.includes(type)) throw inputError(`type must be one of: ${STEP_TYPES.join(', ')}.`);
		const step = { type };
		for (const [key, max] of [['label', 80], ['approver', 120], ['workflow', 200], ['note', 400]]) {
			const value = input[key] === undefined ? existing?.[key] : readString(input, key, max);
			if (value?.trim()) step[key] = value.trim();
		}
		const nextInput = input.next === undefined ? existing?.next ?? [] : readList(input, 'next');
		for (const ref of nextInput) {
			const [kind, target] = ref.split(':');
			const known = kind === 'agent' ? harness.agents.some(agent => agent.fields.name === target) : kind === 'step' ? target === name ? false : Object.hasOwn(harness.steps ?? {}, target) : false;
			if (!known) throw inputError(`next entry "${ref}" must be an existing "agent:<name>" or "step:<name>" (not the step itself).`);
		}
		if (nextInput.length > 0) step.next = nextInput;
		const positions = input.position !== undefined ? { [`step:${name}`]: readPosition(input.position) } : {};
		await updateCanvasModel(layoutPath, { steps: { [name]: step }, positions });
		return { step: { name, ...step }, created: !existing };
	}

	async function deleteStep(input) {
		if (!input || typeof input !== 'object') throw inputError('Input must be an object.');
		const name = readString(input, 'name', LIMITS.name, { required: true }).trim();
		const harness = await scan();
		if (!harness.steps?.[name]) throw contractError('ITEM_NOT_FOUND', `No workflow step named "${name}".`);
		const drafts = await store.list();
		const users = [
			...harness.agents.filter(agent => (agent.fields.handoffs ?? []).includes(name)).map(agent => agent.fields.name),
			...drafts.filter(draft => draft.kind === 'agent' && (draft.fields.handoffs ?? []).includes(name)).map(draft => `${draft.fields.name} (draft)`),
		];
		if (users.length > 0) throw contractError('IN_USE', `Agents still hand off to "${name}": ${[...new Set(users)].join(', ')}. Disconnect them first.`);
		const steps = { [name]: null };
		for (const [other, step] of Object.entries(harness.steps)) {
			if (other !== name && (step.next ?? []).includes(`step:${name}`)) steps[other] = { ...step, next: step.next.filter(ref => ref !== `step:${name}`) };
		}
		await updateCanvasModel(layoutPath, { steps, positions: { [`step:${name}`]: null } });
		return { deleted: name };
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
			if (!ITEM_NODE_ID.test(id) && !DRAFT_NODE_ID.test(id) && !STEP_NODE_ID.test(id)) throw inputError(`Unknown board node "${id}".`);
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
		const { flow, workflow } = await getState();
		return {
			error: flow.error,
			nodes: flow.nodes.map(node => (node.kind === 'step'
				? { id: node.id, kind: 'step', name: node.name, type: node.stepType, label: node.label, approver: node.approver, workflow: node.workflow, next: node.next, x: node.x, y: node.y, missing: node.missing ?? [] }
				: {
					id: node.id,
					kind: node.kind,
					name: node.name,
					status: node.status,
					draftId: node.draftId,
					x: node.x,
					y: node.y,
					sdlc: node.fields.sdlc,
					model: node.fields.model,
					handoffs: node.fields.handoffs ?? [],
					contract: node.fields.contract ?? null,
					editScope: node.fields.editScope ?? [],
					errors: node.errors,
					missing: node.missing ?? [],
				})),
			edges: flow.edges,
			workflow: { order: workflow.order, diagnostics: workflow.diagnostics },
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
		discoverMcpTools: discoverMcp,
		getFlow,
		connect: input => connectNodes(input, true),
		disconnect: input => connectNodes(input, false),
		setPosition,
		setPositions,
		upsertStep,
		deleteStep,
	};
}
