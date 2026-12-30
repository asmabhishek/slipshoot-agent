// Repository I/O for the harness: scan agents/skills, write approved items atomically, sync the AGENTS.md roster.
// No Copilot SDK imports so validate.mjs can run in CI.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	EDIT_SCOPE_SCRIPT,
	addDiagnostic,
	applyRoster,
	checkTokenBudget,
	computeEstimates,
	contractError,
	extractRoster,
	generatedSections,
	itemRelativePath,
	parseItemFile,
	renderItemFile,
	renderRoster,
	validateFields,
} from './contract.mjs';

const extensionDir = path.dirname(fileURLToPath(import.meta.url));
const MODELS_FORMAT = 'slipshoot-agent-builder-models';

export function defaultRepoRoot() {
	return path.resolve(extensionDir, '..', '..', '..');
}

export function hashText(text) {
	return crypto.createHash('sha256').update(text).digest('hex');
}

export async function writeFileAtomic(filePath, content) {
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	const temp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
	try {
		await fs.writeFile(temp, content, 'utf8');
		await fs.rename(temp, filePath);
	} catch (error) {
		await fs.rm(temp, { force: true });
		throw error;
	}
}

async function readOptional(filePath) {
	try {
		return await fs.readFile(filePath, 'utf8');
	} catch (error) {
		if (error?.code === 'ENOENT') return null;
		throw error;
	}
}

export async function loadModels(modelsPath = path.join(extensionDir, 'models.json')) {
	const data = JSON.parse(await fs.readFile(modelsPath, 'utf8'));
	if (data?.format !== MODELS_FORMAT || data.version !== 1 || !Array.isArray(data.models)) {
		throw contractError('INVALID_MODELS', `models.json at "${modelsPath}" has an unrecognized format or version.`);
	}
	return data.models
		.filter(model => model && typeof model.id === 'string' && model.id.trim())
		.map(model => ({ id: model.id.trim(), label: typeof model.label === 'string' ? model.label : model.id.trim() }));
}

async function listAgentFiles(root) {
	const dir = path.join(root, '.github', 'agents');
	let names;
	try {
		names = await fs.readdir(dir, { withFileTypes: true });
	} catch (error) {
		if (error?.code === 'ENOENT') return [];
		throw error;
	}
	return names
		.filter(entry => entry.isFile() && entry.name.endsWith('.md'))
		.map(entry => ({ file: path.join(dir, entry.name), base: entry.name.replace(/\.agent\.md$|\.md$/, '') }));
}

async function listSkillFiles(root) {
	const dir = path.join(root, '.github', 'skills');
	let names;
	try {
		names = await fs.readdir(dir, { withFileTypes: true });
	} catch (error) {
		if (error?.code === 'ENOENT') return [];
		throw error;
	}
	const out = [];
	for (const entry of names) {
		if (!entry.isDirectory()) continue;
		const file = path.join(dir, entry.name, 'SKILL.md');
		if ((await readOptional(file)) !== null) out.push({ file, base: entry.name });
	}
	return out;
}

async function loadItems(root, kind, files) {
	const items = [];
	for (const { file, base } of files) {
		const text = await fs.readFile(file, 'utf8');
		const parsed = parseItemFile(kind, text, base);
		items.push({
			kind,
			path: file,
			relPath: path.relative(root, file).split(path.sep).join('/'),
			baseName: base,
			text,
			hash: hashText(text),
			fields: parsed.fields,
			complex: parsed.complex,
			hasFrontmatter: parsed.hasFrontmatter,
			frontmatterRaw: parsed.frontmatterRaw,
			frontmatterKeys: parsed.frontmatterKeys,
		});
	}
	return items.sort((a, b) => a.fields.name.localeCompare(b.fields.name));
}

/** Validation context shared by saved items and drafts. */
export function validationContext(agents, skills, models, { steps, mcpServers, mcpTools, hookScriptExists } = {}) {
	const delegatedBy = {};
	for (const agent of agents) {
		for (const target of agent.fields.agents ?? []) (delegatedBy[target] ??= []).push(agent.fields.name);
	}
	return {
		skillNames: skills.map(skill => skill.fields.name),
		agentNames: agents.map(agent => agent.fields.name),
		modelIds: models.map(model => model.id),
		agentInvocable: Object.fromEntries(agents.map(agent => [agent.fields.name, agent.fields.modelInvocable])),
		delegatedBy,
		stepNames: steps ? Object.keys(steps) : undefined,
		mcpServers,
		mcpTools,
		hookScriptExists,
	};
}

/** Removes // and /* *\/ comments and trailing commas from JSONC, leaving strings intact. */
export function stripJsonComments(text) {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (char === '"') {
			const end = /"(?:[^"\\]|\\.)*"/y;
			end.lastIndex = i;
			const match = end.exec(text);
			const literal = match ? match[0] : text.slice(i);
			out += literal;
			i += literal.length - 1;
		} else if (char === '/' && text[i + 1] === '/') {
			while (i < text.length && text[i] !== '\n') i++;
			out += '\n';
		} else if (char === '/' && text[i + 1] === '*') {
			const close = text.indexOf('*/', i + 2);
			i = close === -1 ? text.length : close + 1;
		} else {
			out += char;
		}
	}
	return out.replace(/,(\s*[}\]])/g, '$1');
}

/** MCP server names from .vscode/mcp.json ("servers" map), or [] when the file is missing or unreadable. */
export async function readMcpServers(root) {
	const text = await readOptional(path.join(root, '.vscode', 'mcp.json'));
	if (text === null) return [];
	try {
		const data = JSON.parse(stripJsonComments(text));
		return data && typeof data.servers === 'object' && data.servers ? Object.keys(data.servers).sort() : [];
	} catch {
		return [];
	}
}

/** Describes a workflow step for generated hand-off guidance. */
export function stepDescriber(steps = {}) {
	return name => (Object.hasOwn(steps, name) ? steps[name] : null);
}

/** Applies Canvas workflow data (link kinds, hand-offs, role contract) for one agent to its fields. */
export function applyCanvasModel(fields, model, name = fields.name) {
	const links = {};
	for (const [id, link] of Object.entries(model?.links ?? {})) {
		const [from, to] = id.split('>');
		if (from === name && (fields.agents ?? []).includes(to)) links[to] = { ...link };
	}
	fields.links = links;
	fields.handoffs = [...(model?.handoffs?.[name] ?? [])];
	fields.contract = model?.contracts?.[name] ? { ...model.contracts[name] } : null;
	return fields;
}

/**
 * Reads the whole harness and returns items with validation, the roster status and token estimates.
 * The Canvas model (flow-layout.json) supplies intended delegations, which replace any legacy `agents:` frontmatter,
 * plus link kinds, hand-offs and role contracts. `delegations` alone is still accepted.
 */
export async function scanHarness(root, { models, delegations, canvasModel, mcpTools: cachedMcpTools } = {}) {
	const model = canvasModel ?? (delegations ? { delegations } : null);
	const modelList = models ?? (await loadModels());
	const agents = await loadItems(root, 'agent', await listAgentFiles(root));
	const skills = await loadItems(root, 'skill', await listSkillFiles(root));
	for (const agent of agents) {
		agent.legacyAgents = agent.fields.agents;
		if (model?.delegations && Object.hasOwn(model.delegations, agent.fields.name)) agent.fields.agents = [...model.delegations[agent.fields.name]];
		applyCanvasModel(agent.fields, model);
	}
	const agentsMdPath = path.join(root, 'AGENTS.md');
	const agentsMd = (await readOptional(agentsMdPath)) ?? '';
	const mcpServers = await readMcpServers(root);
	// Cached discovery results (per user); servers no longer in .vscode/mcp.json are dropped.
	const mcpTools = Object.fromEntries(Object.entries(cachedMcpTools ?? {}).filter(([server]) => mcpServers.includes(server)));
	const hookScriptExists = (await readOptional(path.join(root, ...EDIT_SCOPE_SCRIPT.split('/')))) !== null;
	const steps = model?.steps ?? {};
	const context = validationContext(agents, skills, modelList, { steps, mcpServers, mcpTools, hookScriptExists });
	for (const item of [...agents, ...skills]) {
		const twin = (item.kind === 'agent' ? agents : skills).find(other => other !== item && other.fields.name === item.fields.name);
		item.validation = validateFields(item.kind, item.fields, {
			...context,
			delegatedBy: item.kind === 'agent' ? context.delegatedBy[item.fields.name] : undefined,
			fileBaseName: item.baseName,
			complex: item.complex,
			frontmatterKeys: item.frontmatterKeys,
			duplicateOf: twin?.relPath,
		});
		if (!item.hasFrontmatter) addDiagnostic(item.validation, 'error', 'frontmatter', 'Missing YAML frontmatter.', 'Add a --- block with name and description at the top.');
	}
	// Generated sections go stale when the Canvas model or a delegate's description changes without re-syncing the agent.
	const describeAgent = name => agents.find(agent => agent.fields.name === name)?.fields.description ?? '';
	const describeStep = stepDescriber(steps);
	for (const agent of agents) {
		if (agent.complex || !agent.hasFrontmatter) continue;
		let expected;
		try {
			expected = renderItemFile('agent', agent.fields, agent.frontmatterRaw, { describeAgent, describeStep });
		} catch {
			continue;
		}
		if (generatedSections(expected) !== generatedSections(agent.text)) {
			addDiagnostic(agent.validation, 'warning', 'generated', 'The generated Delegation / Hand-off / Role contract section is out of date with the Canvas model.',
				'Open the agent with "Edit as draft", review the diff and sync; the canvas regenerates the section.');
		}
	}
	const catalog = { agents, skills };
	const expectedRoster = renderRoster(catalog);
	const currentRoster = extractRoster(agentsMd);
	const estimates = computeEstimates(catalog, agentsMd);
	for (const agent of agents) checkTokenBudget(agent.validation, agent.fields.contract, estimates.agents.find(entry => entry.name === agent.fields.name)?.total ?? 0);
	return {
		root,
		agents,
		skills,
		models: modelList,
		mcpServers,
		mcpTools,
		hookScriptExists,
		steps,
		agentsMdPath,
		agentsMdExists: agentsMd !== '',
		roster: { inSync: currentRoster === expectedRoster, present: currentRoster !== null, expected: expectedRoster, current: currentRoster },
		estimates,
	};
}

/** Regenerates the managed roster section in AGENTS.md. Returns true when the file changed. */
export async function syncRoster(root, scan) {
	const current = scan ?? (await scanHarness(root));
	const agentsMdPath = path.join(root, 'AGENTS.md');
	const text = (await readOptional(agentsMdPath)) ?? '# AGENTS.md\n';
	const next = applyRoster(text, current.roster.expected);
	if (next === text) return false;
	await writeFileAtomic(agentsMdPath, next);
	return true;
}

/**
 * Writes an approved draft to the repo.
 * @param {string} root
 * @param {{ kind: 'agent'|'skill', fields: object, sourcePath: string|null, sourceHash: string|null, originalFrontmatter: string }} draft
 * @param {{ describeAgent?: (name: string) => string }} renderOptions
 */
export async function writeItem(root, draft, renderOptions = {}) {
	const relPath = itemRelativePath(draft.kind, draft.fields.name);
	const target = path.join(root, ...relPath.split('/'));
	const existing = await readOptional(target);
	if (draft.sourcePath) {
		if (path.resolve(draft.sourcePath) !== path.resolve(target)) {
			throw contractError('RENAME_UNSUPPORTED', `Renaming is not supported. Keep the name "${path.basename(draft.sourcePath)}" or create a new item.`);
		}
		if (existing === null || hashText(existing) !== draft.sourceHash) {
			throw contractError('CONFLICT', `${relPath} changed on disk since this draft was opened. Discard the draft and edit again.`);
		}
	} else if (existing !== null) {
		throw contractError('ALREADY_EXISTS', `${relPath} already exists. Choose another name or edit the existing item.`);
	}
	let text = renderItemFile(draft.kind, draft.fields, draft.originalFrontmatter ?? '', renderOptions);
	if (existing?.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
	await writeFileAtomic(target, text);
	return { path: target, relPath };
}
