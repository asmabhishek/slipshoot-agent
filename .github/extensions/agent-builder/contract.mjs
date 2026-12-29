// Shared harness contract: frontmatter rules for agents and skills, the AGENTS.md roster and token estimates.
// Used by the canvas, validate.mjs (CI / coding agent) and documented in .github/skills/manage-harness/SKILL.md.

export const SDLC_STAGES = [
	{ id: 'plan', label: 'Plan' },
	{ id: 'design', label: 'Design' },
	{ id: 'build', label: 'Build' },
	{ id: 'test', label: 'Test & Evaluate' },
	{ id: 'deploy', label: 'Deploy' },
	{ id: 'monitor', label: 'Monitor & Improve' },
];
export const SDLC_IDS = SDLC_STAGES.map(stage => stage.id);
export const SDLC_METADATA_KEY = 'sdlc-stages';
export const TOOL_ALIASES = ['read', 'search', 'edit', 'execute', 'agent', 'web', 'todo'];

/**
 * Export target: GitHub Copilot custom agents and skills as read by the VS Code "Copilot" harness.
 * Only these frontmatter keys and tool names are written; see
 * https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference#harness-compatibility
 */
export const COPILOT_HARNESS = {
	id: 'copilot',
	label: 'VS Code GitHub Copilot',
	agentKeys: [
		'name', 'description', 'target', 'tools', 'model', 'model-policy', 'reasoning-effort', 'skills', 'user-invocable', 'disable-model-invocation',
		'metadata', 'mcp-servers', 'github', 'hooks', 'deferred-tool-loading', 'strict-tools-list', 'include-custom-instructions',
	],
	skillKeys: ['name', 'description', 'argument-hint', 'user-invocable', 'disable-model-invocation', 'license', 'compatibility', 'metadata', 'allowed-tools'],
	unsupportedAgentKeys: {
		agents: 'is a Local-only subagent allowlist; the Copilot harness does not accept it and cannot enforce which agents are called.',
		handoffs: 'is Local-only; the Copilot harness does not accept it.',
		'argument-hint': 'is Local-only for agents; the Copilot harness does not accept it.',
		advancedOptions: 'is Local-only; the Copilot harness does not accept it.',
		infer: 'is retired; use user-invocable and disable-model-invocation.',
	},
	// Compatible aliases are rewritten to their primary alias on export.
	compatibleTools: {
		shell: 'execute', bash: 'execute', powershell: 'execute', notebookread: 'read', multiedit: 'edit', write: 'edit', notebookedit: 'edit',
		grep: 'search', glob: 'search', 'custom-agent': 'agent', task: 'agent', websearch: 'web', webfetch: 'web', todowrite: 'todo',
	},
	localOnlyTools: { 'agent/runsubagent': 'agent', runsubagent: 'agent' },
};
// Likely intent for tool names that are not Copilot aliases; used only to suggest a fix.
const TOOL_SUGGESTIONS = { create: 'edit', view: 'read', str_replace: 'edit', terminal: 'execute', runcommands: 'execute', runinterminal: 'execute', codebase: 'search', fetch: 'web', todos: 'todo' };
export const DELEGATION_START = '<!-- agent-builder:delegation:start -->';
export const DELEGATION_END = '<!-- agent-builder:delegation:end -->';
const DELEGATION_BLOCK = /\n*<!-- agent-builder:delegation:start -->[\s\S]*?<!-- agent-builder:delegation:end -->\n*/;
export const ROSTER_START = '<!-- harness-roster:start -->';
export const ROSTER_END = '<!-- harness-roster:end -->';
export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const AGENT_BODY_LIMIT = 30000;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const CHARS_PER_TOKEN = 4;

// Keys the builder owns. "agents" is listed so legacy values are dropped on export; delegations live in Canvas metadata.
const MANAGED_KEYS = {
	agent: ['name', 'description', 'model', 'tools', 'skills', 'agents', 'user-invocable', 'disable-model-invocation', 'metadata'],
	skill: ['name', 'description', 'user-invocable', 'disable-model-invocation', 'metadata'],
};

export function contractError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

// ---------- Frontmatter (YAML subset) ----------

export function splitFrontmatter(text) {
	const source = text.replace(/^\uFEFF/, '');
	const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
	if (!match) return { hasFrontmatter: false, raw: '', body: source };
	return { hasFrontmatter: true, raw: match[1], body: source.slice(match[0].length) };
}

function stripComment(value) {
	if (/^["']/.test(value)) return value;
	const index = value.search(/\s#/);
	return index === -1 ? value : value.slice(0, index).trimEnd();
}

function parseScalar(token) {
	const value = token.trim();
	if (value.startsWith('"')) {
		if (!value.endsWith('"') || value.length < 2) return { complex: true };
		try {
			return { value: JSON.parse(value) };
		} catch {
			return { complex: true };
		}
	}
	if (value.startsWith("'")) {
		if (!value.endsWith("'") || value.length < 2) return { complex: true };
		return { value: value.slice(1, -1).replace(/''/g, "'") };
	}
	if (/^(true|false)$/i.test(value)) return { value: value.toLowerCase() === 'true' };
	if (/^(null|~)?$/i.test(value)) return { value: null };
	if (/^[|>{&*!]/.test(value)) return { complex: true };
	return { value };
}

function splitFlowList(inner) {
	const items = [];
	let current = '';
	let quote = '';
	for (const char of inner) {
		if (quote) {
			current += char;
			if (char === quote) quote = '';
		} else if (char === '"' || char === "'") {
			quote = char;
			current += char;
		} else if (char === ',') {
			items.push(current);
			current = '';
		} else {
			current += char;
		}
	}
	if (current.trim() !== '') items.push(current);
	return items;
}

function parseInlineValue(rest) {
	const value = stripComment(rest.trim());
	if (value.startsWith('[')) {
		if (!value.endsWith(']')) return { complex: true };
		const out = [];
		for (const part of splitFlowList(value.slice(1, -1))) {
			const parsed = parseScalar(part);
			if (parsed.complex || typeof parsed.value === 'object') return { complex: true };
			out.push(String(parsed.value));
		}
		return { value: out };
	}
	return parseScalar(value);
}

/** Parses the YAML subset used by agent/skill files. Returns ordered entries and whether anything was not understood. */
export function parseFrontmatter(raw) {
	const lines = raw.split(/\r?\n/);
	const entries = [];
	let complex = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
		const match = /^([A-Za-z0-9_.-]+):(?:[ \t]+(.*))?$/.exec(line);
		if (!match) {
			complex = true;
			continue;
		}
		const [, key, rest] = match;
		if (rest !== undefined && rest.trim() !== '') {
			const parsed = parseInlineValue(rest);
			if (parsed.complex) complex = true;
			else entries.push({ key, value: parsed.value });
			continue;
		}
		const block = [];
		while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
			i++;
			if (lines[i].trim() !== '') block.push(lines[i]);
		}
		if (block.length === 0) {
			entries.push({ key, value: null });
			continue;
		}
		const indent = /^\s+/.exec(block[0])[0];
		const isList = block.every(item => item.startsWith(`${indent}- `) && !/^\s/.test(item.slice(indent.length + 2)));
		if (isList) {
			const list = [];
			for (const item of block) {
				const parsed = parseScalar(stripComment(item.slice(indent.length + 2)));
				if (parsed.complex || typeof parsed.value === 'object') complex = true;
				else list.push(String(parsed.value));
			}
			entries.push({ key, value: list });
			continue;
		}
		const map = {};
		let mapOk = true;
		for (const item of block) {
			const rest = item.slice(indent.length);
			const sub = /^([A-Za-z0-9_.-]+):[ \t]+(.+)$/.exec(rest);
			if (!item.startsWith(indent) || /^\s/.test(rest) || !sub) {
				mapOk = false;
				break;
			}
			const parsed = parseScalar(stripComment(sub[2]));
			if (parsed.complex || parsed.value === null) {
				mapOk = false;
				break;
			}
			map[sub[1]] = String(parsed.value);
		}
		if (mapOk) entries.push({ key, value: map });
		else complex = true;
	}
	return { entries, complex };
}

function needsQuotes(value) {
	return (
		value === '' ||
		/^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(value) ||
		/:\s|\s#|:$/.test(value) ||
		/\s$/.test(value) ||
		/[\r\n\t]/.test(value) ||
		/^(true|false|null|yes|no|on|off|~)$/i.test(value) ||
		/^[-+]?(\d|\.\d)/.test(value)
	);
}

function formatScalar(value) {
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	const text = String(value);
	return needsQuotes(text) ? JSON.stringify(text) : text;
}

export function serializeFrontmatter(entries) {
	const lines = [];
	for (const { key, value } of entries) {
		if (value === undefined) continue;
		if (Array.isArray(value)) {
			lines.push(`${key}: [${value.map(item => JSON.stringify(String(item))).join(', ')}]`);
		} else if (value && typeof value === 'object') {
			lines.push(`${key}:`);
			for (const [subKey, subValue] of Object.entries(value)) lines.push(`  ${subKey}: ${formatScalar(subValue)}`);
		} else if (value === null) {
			lines.push(`${key}:`);
		} else {
			lines.push(`${key}: ${formatScalar(value)}`);
		}
	}
	return lines.join('\n');
}

// ---------- Item model ----------

function entryValue(entries, key) {
	return entries.find(entry => entry.key === key)?.value;
}

function asList(value) {
	if (value === undefined || value === null) return [];
	if (Array.isArray(value)) return value.map(String);
	return String(value)
		.split(',')
		.map(part => part.trim())
		.filter(Boolean);
}

export function parseSdlc(value) {
	return asList(value)
		.map(part => part.toLowerCase())
		.filter((part, index, all) => all.indexOf(part) === index);
}

/** Converts a file's text into the normalized fields the builder edits. */
export function parseItemFile(kind, text, fallbackName) {
	const { hasFrontmatter, raw, body } = splitFrontmatter(text);
	const { entries, complex } = parseFrontmatter(raw);
	const metadata = entryValue(entries, 'metadata');
	const toolsValue = entryValue(entries, 'tools');
	const fields = {
		name: String(entryValue(entries, 'name') ?? fallbackName ?? ''),
		description: String(entryValue(entries, 'description') ?? ''),
		model: asList(entryValue(entries, 'model')),
		tools: toolsValue === undefined ? null : asList(toolsValue),
		skills: asList(entryValue(entries, 'skills')),
		agents: asList(entryValue(entries, 'agents')),
		userInvocable: entryValue(entries, 'user-invocable') !== false,
		modelInvocable: entryValue(entries, 'disable-model-invocation') !== true,
		sdlc: metadata && typeof metadata === 'object' ? parseSdlc(metadata[SDLC_METADATA_KEY]) : [],
		body: body.replace(/^\r?\n/, '').replace(/\r\n/g, '\n').replace(DELEGATION_BLOCK, '\n'),
	};
	if (kind === 'skill') {
		fields.model = [];
		fields.tools = null;
		fields.skills = [];
		fields.agents = [];
	}
	return { fields, entries, complex, hasFrontmatter, frontmatterRaw: raw, frontmatterKeys: entries.map(entry => entry.key) };
}

export function isSupportedKey(kind, key) {
	return (kind === 'agent' ? COPILOT_HARNESS.agentKeys : COPILOT_HARNESS.skillKeys).includes(key);
}

/** Maps compatible and Local-only aliases to Copilot primary aliases. Unknown names are kept (validation blocks them). */
export function normalizeTools(tools) {
	if (tools === null) return null;
	const out = [];
	for (const tool of tools) {
		const lower = tool.toLowerCase();
		const mapped = COPILOT_HARNESS.compatibleTools[lower] ?? COPILOT_HARNESS.localOnlyTools[lower] ?? (TOOL_ALIASES.includes(lower) ? lower : tool);
		if (!out.includes(mapped)) out.push(mapped);
	}
	return out;
}

function shortPurpose(description) {
	const first = String(description).split(/(?<=\.)\s/)[0] ?? '';
	return first.length > 140 ? `${first.slice(0, 137).trimEnd()}...` : first;
}

/** Generated body section describing intended delegates. Guidance for the model, not an enforced allowlist. */
export function renderDelegationSection(delegates, describe = () => '') {
	if (delegates.length === 0) return '';
	return [
		DELEGATION_START,
		'## Delegation',
		'',
		'When a task needs one of these specialists, you can delegate it with the `agent` tool. This list is guidance, not a restriction: Copilot does not enforce which agents you may call.',
		'',
		...delegates.map(name => {
			const purpose = shortPurpose(describe(name) ?? '');
			return `- \`${name}\`${purpose ? `: ${purpose}` : ''}`;
		}),
		DELEGATION_END,
	].join('\n');
}

/**
 * Builds file text from fields for the Copilot harness. Keeps supported unknown keys (and their order) from the
 * original frontmatter, drops keys the harness does not accept, and never writes `agents:`.
 * @param {{ describeAgent?: (name: string) => string }} options
 */
export function renderItemFile(kind, fields, originalRaw = '', { describeAgent } = {}) {
	const { entries: original, complex } = parseFrontmatter(originalRaw);
	if (complex) {
		throw contractError(
			'UNSUPPORTED_FRONTMATTER',
			'This file uses frontmatter the builder cannot safely rewrite (for example hooks, handoffs or nested objects). Edit it by hand.',
		);
	}
	const managed = new Set(MANAGED_KEYS[kind]);
	const values = new Map();
	values.set('name', fields.name);
	values.set('description', fields.description);
	if (kind === 'agent') {
		if (fields.model.length > 0) values.set('model', fields.model.length === 1 ? fields.model[0] : fields.model);
		if (fields.tools !== null) values.set('tools', normalizeTools(fields.tools));
		if (fields.skills.length > 0) values.set('skills', fields.skills);
	}
	values.set('user-invocable', Boolean(fields.userInvocable));
	values.set('disable-model-invocation', !fields.modelInvocable);
	const previousMetadata = entryValue(original, 'metadata');
	const metadata = { ...(previousMetadata && typeof previousMetadata === 'object' ? previousMetadata : {}) };
	delete metadata[SDLC_METADATA_KEY];
	if (fields.sdlc.length > 0) metadata[SDLC_METADATA_KEY] = fields.sdlc.join(',');
	if (Object.keys(metadata).length > 0) values.set('metadata', metadata);

	const output = [];
	const written = new Set();
	for (const entry of original) {
		if (managed.has(entry.key)) {
			if (values.has(entry.key) && !written.has(entry.key)) {
				output.push({ key: entry.key, value: values.get(entry.key) });
				written.add(entry.key);
			}
		} else if (isSupportedKey(kind, entry.key)) {
			output.push(entry);
		}
	}
	for (const key of MANAGED_KEYS[kind]) {
		if (values.has(key) && !written.has(key)) output.push({ key, value: values.get(key) });
	}
	const delegation = kind === 'agent' ? renderDelegationSection(fields.agents ?? [], describeAgent) : '';
	const ownBody = fields.body.replace(/\r\n/g, '\n').replace(DELEGATION_BLOCK, '\n').replace(/^\n+/, '').replace(/\s*$/, '');
	const body = `${[ownBody, delegation].filter(Boolean).join('\n\n')}\n`;
	return `---\n${serializeFrontmatter(output)}\n---\n\n${body}`;
}

export function itemRelativePath(kind, name) {
	return kind === 'agent' ? `.github/agents/${name}.agent.md` : `.github/skills/${name}/SKILL.md`;
}

// ---------- Defaults for "create from description" ----------

const STOP_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'that', 'this', 'it', 'is', 'are', 'be', 'agent', 'skill', 'which', 'who', 'will', 'should', 'can', 'me', 'my', 'our', 'we', 'i']);

export function suggestName(description) {
	const words = String(description)
		.toLowerCase()
		.replace(/[^a-z0-9\s-]/g, ' ')
		.split(/[\s-]+/)
		.filter(word => word && !STOP_WORDS.has(word));
	const name = words.slice(0, 3).join('-').slice(0, 64).replace(/-+$/, '');
	return name || 'new-item';
}

function titleCase(name) {
	return name
		.split('-')
		.filter(Boolean)
		.map(part => part[0].toUpperCase() + part.slice(1))
		.join(' ');
}

export function defaultBody(kind, name, description) {
	const title = titleCase(name) || 'New Item';
	if (kind === 'agent') {
		return [
			`You are the **${title}** for this repository.`,
			'',
			'## Purpose',
			'',
			description || 'Describe what this agent owns.',
			'',
			'## Context first',
			'',
			'Read `AGENTS.md` first and use its Feature-to-File Index to open only the files you need.',
			'',
			'## How to work',
			'',
			'1. Restate the task and list the inputs you need before acting.',
			'2. Do the work in small, verifiable steps.',
			'3. Verify the result with the repository checks that cover your change.',
			'',
			'## Output',
			'',
			'- A short summary of what changed and how it was verified.',
			'',
			'## Boundaries',
			'',
			'- Stay within this role. Hand unrelated work back to the user or the lead agent.',
			'',
		].join('\n');
	}
	return [
		`# ${title}`,
		'',
		description || 'Describe what this skill does and when to use it.',
		'',
		'## When to use',
		'',
		'- Describe the trigger for this skill.',
		'',
		'## Steps',
		'',
		'1. First step.',
		'2. Second step.',
		'',
		'## Output',
		'',
		'- What the skill returns.',
		'',
	].join('\n');
}

// ---------- Validation ----------

/** Adds a diagnostic and keeps the flat errors/warnings lists in step. */
export function addDiagnostic(validation, severity, field, message, fix = '') {
	validation.diagnostics.push({ severity, field, message, fix });
	(severity === 'error' ? validation.errors : validation.warnings).push(message);
}

const WHEN_CUE = /\bwhen|\buse (it )?(for|to|after|before|during)\b|\bwhenever\b/i;

/**
 * Returns { errors, warnings, diagnostics }. Each diagnostic names the form field it belongs to and a suggested fix.
 * @param {'agent'|'skill'} kind
 * @param {object} fields
 * @param {{ skillNames?: string[], agentNames?: string[], modelIds?: string[], fileBaseName?: string, complex?: boolean,
 *   frontmatterKeys?: string[], duplicateOf?: string, delegatedBy?: string[], agentInvocable?: Record<string, boolean>, exporting?: boolean }} context
 */
export function validateFields(kind, fields, context = {}) {
	const result = { errors: [], warnings: [], diagnostics: [] };
	const error = (field, message, fix) => addDiagnostic(result, 'error', field, message, fix);
	const warn = (field, message, fix) => addDiagnostic(result, 'warning', field, message, fix);
	// Saved files only warn about export problems; a draft that would write them is blocked.
	const exportProblem = context.exporting ? error : warn;
	if (!NAME_PATTERN.test(fields.name) || fields.name.length > 64) {
		error('name', 'Name must be 1-64 lowercase letters, digits and single hyphens (for example "code-reviewer").', 'Use lowercase words joined by single hyphens.');
	}
	if (context.duplicateOf) error('name', `Another ${kind} is already named "${fields.name}" (${context.duplicateOf}).`, 'Pick a unique name, or edit the existing item instead.');
	if (!fields.description.trim()) {
		error('description', 'Description is required: say what it does and when to use it.', 'Write one sentence on what it does, then "Use when ...".');
	} else if (!WHEN_CUE.test(fields.description)) {
		warn('description', 'Description does not say when to use it, so Copilot has little to go on when choosing or delegating.', 'Add a sentence such as "Use when ...".');
	}
	if (kind === 'skill' && fields.description.length > SKILL_DESCRIPTION_LIMIT) {
		error('description', `Skill description must be at most ${SKILL_DESCRIPTION_LIMIT} characters.`, 'Shorten it; move detail into the instructions.');
	}
	if (!fields.body.trim()) error('body', 'Instructions (body) are required.', 'Describe the role, steps and expected output.');
	if (kind === 'agent' && fields.body.length > AGENT_BODY_LIMIT) {
		error('body', `Agent instructions must be at most ${AGENT_BODY_LIMIT} characters (GitHub limit).`, 'Move shared rules into AGENTS.md or a skill.');
	}
	const badStages = fields.sdlc.filter(stage => !SDLC_IDS.includes(stage));
	if (badStages.length > 0) error('sdlc', `Unknown AI SDLC stage(s): ${badStages.join(', ')}. Use: ${SDLC_IDS.join(', ')}.`, `Use only: ${SDLC_IDS.join(', ')}.`);
	if (fields.sdlc.length === 0) {
		warn('sdlc', 'No AI SDLC stage tagged.', 'Tick at least one AI SDLC stage. It is written as metadata.sdlc-stages and drives the roster column and the stage filter.');
	}
	if (!fields.userInvocable && !fields.modelInvocable) {
		warn('invocation', 'Neither users nor other agents can invoke this, so it will never run.', 'Allow model invocation; use "hidden from picker" (user-invocable: false) to hide it instead.');
	}
	if (kind === 'agent' && (context.delegatedBy ?? []).length > 0 && !fields.modelInvocable) {
		warn('invocation', `${context.delegatedBy.join(', ')} delegate to this agent, but disable-model-invocation stops Copilot from running it as a subagent.`, 'Allow other agents to call it. To hide it from users, untick the picker option instead.');
	}
	if (context.fileBaseName && context.fileBaseName !== fields.name) {
		warn('name', `Name "${fields.name}" does not match its file or folder name "${context.fileBaseName}".`, 'Rename the file or folder to match, or create a new item.');
	}
	if (context.complex) warn('frontmatter', 'Frontmatter has fields the builder cannot rewrite; edit this file by hand.', 'Edit the file directly in the editor.');
	for (const key of context.frontmatterKeys ?? []) {
		if (isSupportedKey(kind, key)) continue;
		const reason = kind === 'agent' ? COPILOT_HARNESS.unsupportedAgentKeys[key] : undefined;
		const fix = key === 'agents'
			? 'Sync from the canvas: the list moves to Canvas metadata (shown as "delegates to" links) and the file drops agents:.'
			: 'Remove it. The canvas drops it when it writes this file.';
		warn('frontmatter', `\`${key}\` ${reason ?? `is not supported by the ${COPILOT_HARNESS.label} export.`}`, fix);
	}
	if (kind === 'agent') {
		if (context.skillNames) {
			const missing = fields.skills.filter(skill => !context.skillNames.includes(skill));
			if (missing.length > 0) warn('skills', `Skill(s) not found in .github/skills: ${missing.join(', ')}.`, 'Create the skill, or untick it.');
		}
		const delegates = fields.agents ?? [];
		if (delegates.includes(fields.name)) error('agents', 'An agent cannot list itself as a subagent.', 'Remove it from "Delegates to".');
		if (context.agentNames) {
			const missing = delegates.filter(agent => !context.agentNames.includes(agent));
			if (missing.length > 0) warn('agents', `Delegate agent(s) not found in .github/agents: ${missing.join(', ')}.`, 'Create the agent, or remove the link.');
		}
		const blocked = delegates.filter(agent => context.agentInvocable?.[agent] === false);
		if (blocked.length > 0) {
			warn('agents', `${blocked.join(', ')} disable model invocation, so Copilot cannot delegate to them.`, 'Open each one and allow other agents to call it.');
		}
		if (delegates.length > 0 && fields.tools !== null && !normalizeTools(fields.tools).some(tool => ['agent', '*'].includes(tool.toLowerCase()))) {
			warn('tools', 'Delegation needs the "agent" tool.', 'Tick the agent tool.');
		}
		if (context.modelIds) {
			const unknown = fields.model.filter(model => !context.modelIds.includes(model));
			if (unknown.length > 0) warn('model', `Model(s) not in models.json: ${unknown.join(', ')}. Check the id your host lists.`, 'Pick a model from the list, or leave empty for the default.');
		}
		for (const tool of fields.tools ?? []) {
			const lower = tool.toLowerCase();
			if (COPILOT_HARNESS.localOnlyTools[lower]) {
				exportProblem('tools', `Tool "${tool}" is Local-only; the Copilot harness delegates with "agent".`, `Use "${COPILOT_HARNESS.localOnlyTools[lower]}".`);
			} else if (!TOOL_ALIASES.includes(lower) && !COPILOT_HARNESS.compatibleTools[lower] && tool !== '*' && !tool.includes('/')) {
				const suggestion = TOOL_SUGGESTIONS[lower];
				exportProblem('tools', `Tool "${tool}" is not a ${COPILOT_HARNESS.label} tool name.`, suggestion ? `Use "${suggestion}" instead.` : `Use one of: ${TOOL_ALIASES.join(', ')}, or an MCP tool as server/tool.`);
			}
		}
	}
	return result;
}

// ---------- Diff ----------

/** Line diff (LCS) for reviewing generated files. Returns [{ op: ' ' | '+' | '-', text }]. */
export function lineDiff(before, after) {
	const a = before === '' ? [] : String(before).replace(/\r\n/g, '\n').split('\n');
	const b = after === '' ? [] : String(after).replace(/\r\n/g, '\n').split('\n');
	const n = a.length;
	const m = b.length;
	if (n * m > 4_000_000) return [...a.map(text => ({ op: '-', text })), ...b.map(text => ({ op: '+', text }))];
	const table = new Uint32Array((n + 1) * (m + 1));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			table[i * (m + 1) + j] = a[i] === b[j] ? table[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(table[(i + 1) * (m + 1) + j], table[i * (m + 1) + j + 1]);
		}
	}
	const out = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			out.push({ op: ' ', text: a[i++] });
			j++;
		} else if (table[(i + 1) * (m + 1) + j] >= table[i * (m + 1) + j + 1]) out.push({ op: '-', text: a[i++] });
		else out.push({ op: '+', text: b[j++] });
	}
	while (i < n) out.push({ op: '-', text: a[i++] });
	while (j < m) out.push({ op: '+', text: b[j++] });
	return out;
}

// ---------- Token estimates ----------

export function estimateTokens(text) {
	return Math.ceil(String(text ?? '').length / CHARS_PER_TOKEN);
}

/**
 * @param {{ agents: Array<{fields: object, text: string}>, skills: Array<{fields: object, text: string}> }} catalog
 * @param {string} agentsMdText
 */
export function computeEstimates(catalog, agentsMdText) {
	const skillByName = new Map(catalog.skills.map(skill => [skill.fields.name, skill]));
	const agentsMd = estimateTokens(agentsMdText);
	const skillCatalog = catalog.skills
		.filter(skill => skill.fields.modelInvocable)
		.reduce((sum, skill) => sum + estimateTokens(`${skill.fields.name}: ${skill.fields.description}`) + 8, 0);
	const base = agentsMd + skillCatalog;
	const agents = catalog.agents.map(agent => {
		const own = estimateTokens(agent.text);
		const skills = agent.fields.skills.reduce((sum, name) => sum + estimateTokens(skillByName.get(name)?.text ?? ''), 0);
		return { name: agent.fields.name, own, skills, total: base + own + skills };
	});
	const skills = catalog.skills.map(skill => ({ name: skill.fields.name, own: estimateTokens(skill.text) }));
	const harnessTotal = base + agents.reduce((sum, agent) => sum + agent.own + agent.skills, 0);
	return {
		method: `~${CHARS_PER_TOKEN} characters per token (estimate)`,
		base: { agentsMd, skillCatalog, total: base },
		agents,
		skills,
		harnessTotal,
	};
}

// ---------- AGENTS.md roster ----------

function cell(text) {
	return String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function stageLabels(stages) {
	return stages.map(id => SDLC_STAGES.find(stage => stage.id === id)?.label ?? id).join(', ') || '-';
}

export function renderRoster(catalog) {
	const agents = [...catalog.agents].sort((a, b) => a.fields.name.localeCompare(b.fields.name));
	const skills = [...catalog.skills].sort((a, b) => a.fields.name.localeCompare(b.fields.name));
	const lines = [
		ROSTER_START,
		'## 6. Agent & Skill Roster (generated)',
		'',
		'Generated from `.github/agents` and `.github/skills` by the Agent Builder canvas or `node .github/extensions/agent-builder/validate.mjs --write-roster`. Do not edit this section by hand; edit the agent or skill file instead.',
		'',
		'| Agent | Use for | Model | Skills | Calls | AI SDLC | In picker | Subagent |',
		'|---|---|---|---|---|---|---|---|',
	];
	const codeList = names => names.map(name => `\`${name}\``).join(', ') || '-';
	for (const { fields } of agents) {
		lines.push(
			`| \`${cell(fields.name)}\` | ${cell(shortPurpose(fields.description))} | ${cell(fields.model.join(', ') || 'default')} | ${cell(codeList(fields.skills))} | ${cell(codeList(fields.agents ?? []))} | ${cell(stageLabels(fields.sdlc))} | ${fields.userInvocable ? 'yes' : 'no'} | ${fields.modelInvocable ? 'yes' : 'no'} |`,
		);
	}
	if (agents.length === 0) lines.push('| - | No agents yet. | - | - | - | - | - | - |');
	lines.push('', '| Skill | Use for | AI SDLC | Slash command | Auto-load |', '|---|---|---|---|---|');
	for (const { fields } of skills) {
		lines.push(
			`| \`${cell(fields.name)}\` | ${cell(shortPurpose(fields.description))} | ${cell(stageLabels(fields.sdlc))} | ${fields.userInvocable ? 'yes' : 'no'} | ${fields.modelInvocable ? 'yes' : 'no'} |`,
		);
	}
	if (skills.length === 0) lines.push('| - | No skills yet. | - | - | - |');
	lines.push(ROSTER_END);
	return lines.join('\n');
}

export function extractRoster(agentsMdText) {
	const start = agentsMdText.indexOf(ROSTER_START);
	const end = agentsMdText.indexOf(ROSTER_END);
	if (start === -1 || end === -1 || end < start) return null;
	return agentsMdText.slice(start, end + ROSTER_END.length).replace(/\r\n/g, '\n');
}

export function applyRoster(agentsMdText, roster) {
	const eol = agentsMdText.includes('\r\n') ? '\r\n' : '\n';
	const block = roster.replace(/\r?\n/g, eol);
	const start = agentsMdText.indexOf(ROSTER_START);
	const end = agentsMdText.indexOf(ROSTER_END);
	if (start !== -1 && end !== -1 && end > start) {
		return agentsMdText.slice(0, start) + block + agentsMdText.slice(end + ROSTER_END.length);
	}
	const trimmed = agentsMdText.replace(/\s*$/, '');
	return `${trimmed}${eol}${eol}---${eol}${eol}${block}${eol}`;
}
