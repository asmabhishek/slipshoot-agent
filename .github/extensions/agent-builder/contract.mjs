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
export const CONTRACT_START = '<!-- agent-builder:contract:start -->';
export const CONTRACT_END = '<!-- agent-builder:contract:end -->';
const CONTRACT_BLOCK = /\n*<!-- agent-builder:contract:start -->[\s\S]*?<!-- agent-builder:contract:end -->\n*/;
const GENERATED_BLOCKS = /<!-- agent-builder:(delegation|contract):start -->[\s\S]*?<!-- agent-builder:\1:end -->/g;
// Workflow link kinds between agents. "next" is the default and is not stored; on-fail and feedback are back edges.
export const LINK_KINDS = ['next', 'parallel', 'on-pass', 'on-fail', 'feedback'];
export const BACK_LINK_KINDS = ['on-fail', 'feedback'];
export const STEP_TYPES = ['start', 'gate', 'pipeline'];
export const MAX_LOOPS_LIMIT = 10;
export const CONTRACT_TEXT_LIMIT = 600;
// Agent-scoped preToolUse hook that keeps file edits inside the agent's approved scope (Copilot harness).
export const EDIT_SCOPE_SCRIPT = '.github/hooks/edit-scope.mjs';
export const EDIT_SCOPE_GLOB = /^[A-Za-z0-9_.*/?-]+$/;
const EDIT_SCOPE_COMMAND = /^command: node \.github\/hooks\/edit-scope\.mjs((?: "[A-Za-z0-9_.*/?-]+")+)$/;
export const ROSTER_START = '<!-- harness-roster:start -->';
export const ROSTER_END = '<!-- harness-roster:end -->';
export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const AGENT_BODY_LIMIT = 30000;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const CHARS_PER_TOKEN = 4;

// Keys the builder owns. "agents" is listed so legacy values are dropped on export; delegations live in Canvas metadata.
const MANAGED_KEYS = {
	agent: ['name', 'description', 'model', 'tools', 'skills', 'agents', 'user-invocable', 'disable-model-invocation', 'metadata', 'hooks'],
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
		if (key === 'hooks') {
			const editScope = parseEditScopeHook(block);
			if (editScope) entries.push({ key, value: { editScope } });
			else complex = true;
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

/** Recognizes only the hooks block the builder generates for an edit scope; any other hooks stay hand-edited. */
function parseEditScopeHook(block) {
	const lines = block.map(line => line.trim());
	if (lines.length !== 4 || lines[0] !== 'preToolUse:' || lines[1] !== '- type: command' || lines[3] !== 'timeoutSec: 10') return null;
	const match = EDIT_SCOPE_COMMAND.exec(lines[2]);
	return match ? [...match[1].matchAll(/"([^"]+)"/g)].map(item => item[1]) : null;
}

function editScopeHookLines(globs) {
	return [
		'  preToolUse:',
		'    - type: command',
		`      command: node ${EDIT_SCOPE_SCRIPT}${globs.map(glob => ` "${glob}"`).join('')}`,
		'      timeoutSec: 10',
	];
}

export function serializeFrontmatter(entries) {
	const lines = [];
	for (const { key, value } of entries) {
		if (value === undefined) continue;
		if (key === 'hooks' && Array.isArray(value?.editScope)) {
			lines.push(`${key}:`, ...editScopeHookLines(value.editScope));
		} else if (Array.isArray(value)) {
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
		// Canvas-model workflow data (applied by the scanner); editScope comes from the generated hooks block.
		links: {},
		handoffs: [],
		contract: null,
		editScope: entryValue(entries, 'hooks')?.editScope ?? [],
		body: stripGenerated(body.replace(/^\r?\n/, '').replace(/\r\n/g, '\n'), '\n'),
	};
	if (kind === 'skill') {
		fields.model = [];
		fields.tools = null;
		fields.skills = [];
		fields.agents = [];
		fields.editScope = [];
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

function stripGenerated(body, replacement) {
	return body.replace(CONTRACT_BLOCK, replacement).replace(DELEGATION_BLOCK, replacement);
}

/** Returns the generated sections of a file, normalized, to detect sections that are out of date with the Canvas model. */
export function generatedSections(text) {
	return [...String(text).replace(/\r\n/g, '\n').matchAll(GENERATED_BLOCKS)].map(match => match[0]).join('\n');
}

function linkNote(link, parallelPeers) {
	const notes = [];
	if (link?.kind === 'parallel') notes.push(parallelPeers.length ? `run in parallel with ${parallelPeers.map(name => `\`${name}\``).join(', ')}` : 'can run in parallel');
	if (link?.kind === 'on-pass') notes.push('only when your checks pass');
	if (link?.kind === 'on-fail') notes.push(`only when your checks fail: send the evidence back${link.maxLoops ? `; at most ${link.maxLoops} fix loop${link.maxLoops === 1 ? '' : 's'}, then stop and report` : ''}`);
	if (link?.kind === 'feedback') notes.push('feedback: send evidence-backed follow-up items');
	if (link?.condition) notes.push(`when ${link.condition.replace(/\s+/g, ' ').trim()}`);
	return notes.length ? ` (${notes.join('; ')})` : '';
}

function handoffLine(name, step) {
	if (!step) return `- Hand off to the workflow step **${name}**.`;
	const label = step.label || name;
	const after = (step.next ?? []).map(ref => `\`${ref.replace(/^(agent|step):/, '')}\``);
	const then = after.length ? ` After approval the flow continues with ${after.join(', ')}.` : '';
	if (step.type === 'gate') {
		return `- Stop at the human approval gate **${label}**${step.approver ? ` (approver: ${step.approver})` : ''}. Do not continue past it yourself.${then}`;
	}
	if (step.type === 'pipeline') {
		return `- Hand off to the pipeline **${label}**${step.workflow ? ` (\`${step.workflow}\`)` : ''}. Do not deploy or run it yourself.`;
	}
	return `- Hand off to the workflow step **${label}**.`;
}

/**
 * Generated body section describing intended delegates and hand-offs. Guidance for the model, not an enforced allowlist.
 * With default ("next") links and no hand-offs the output matches the original delegation section exactly.
 * @param {string[]} delegates
 * @param {(name: string) => string} describe
 * @param {{ links?: Record<string, {kind: string, maxLoops?: number, condition?: string}>, handoffs?: string[], describeStep?: (name: string) => object|null }} workflow
 */
export function renderDelegationSection(delegates, describe = () => '', { links = {}, handoffs = [], describeStep = () => null } = {}) {
	if (delegates.length === 0 && handoffs.length === 0) return '';
	const parallel = delegates.filter(name => links[name]?.kind === 'parallel');
	const lines = [DELEGATION_START];
	if (delegates.length > 0) {
		lines.push(
			'## Delegation',
			'',
			'When a task needs one of these specialists, you can delegate it with the `agent` tool. This list is guidance, not a restriction: Copilot does not enforce which agents you may call.',
			'',
			...delegates.map(name => {
				const purpose = shortPurpose(describe(name) ?? '');
				return `- \`${name}\`${purpose ? `: ${purpose}` : ''}${linkNote(links[name], parallel.filter(peer => peer !== name))}`;
			}),
		);
	}
	if (handoffs.length > 0) {
		if (delegates.length > 0) lines.push('');
		lines.push('## Hand-off', '', ...handoffs.map(name => handoffLine(name, describeStep(name))));
	}
	lines.push(DELEGATION_END);
	return lines.join('\n');
}

/** Generated "Role contract" section from Canvas contract fields. Empty when no contract text is set. */
export function renderContractSection(contract) {
	if (!contract) return '';
	const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
	const output = clean(contract.output);
	const sentence = text => text && !/[.!?]$/.test(text) ? `${text}.` : text;
	const outputText = [contract.outputWords ? sentence(output) : output, contract.outputWords ? `Keep it under ${contract.outputWords} words.` : ''].filter(Boolean).join(' ');
	const rows = [
		['Inputs', clean(contract.inputs)],
		['Output', outputText],
		['Done when', clean(contract.checks)],
		['Stop', clean(contract.stop)],
	].filter(([, value]) => value);
	if (rows.length === 0) return '';
	return [CONTRACT_START, '## Role contract', '', ...rows.map(([label, value]) => `- **${label}:** ${value}`), CONTRACT_END].join('\n');
}

/**
 * Builds file text from fields for the Copilot harness. Keeps supported unknown keys (and their order) from the
 * original frontmatter, drops keys the harness does not accept, and never writes `agents:`.
 * @param {{ describeAgent?: (name: string) => string, describeStep?: (name: string) => object|null }} options
 */
export function renderItemFile(kind, fields, originalRaw = '', { describeAgent, describeStep } = {}) {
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
		if ((fields.editScope ?? []).length > 0) values.set('hooks', { editScope: fields.editScope });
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
	const delegation = kind === 'agent'
		? renderDelegationSection(fields.agents ?? [], describeAgent, { links: fields.links ?? {}, handoffs: fields.handoffs ?? [], describeStep })
		: '';
	const contract = kind === 'agent' ? renderContractSection(fields.contract) : '';
	const ownBody = stripGenerated(fields.body.replace(/\r\n/g, '\n'), '\n').replace(/^\n+/, '').replace(/\s*$/, '');
	const body = `${[ownBody, contract, delegation].filter(Boolean).join('\n\n')}\n`;
	return `---\n${serializeFrontmatter(output)}\n---\n\n${body}`;
}

export function itemRelativePath(kind, name) {
	return kind === 'agent' ? `.github/agents/${name}.agent.md` : `.github/skills/${name}/SKILL.md`;
}

// ---------- Defaults for "create from description" ----------

const STOP_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'that', 'this', 'it', 'is', 'are', 'be', 'agent', 'skill', 'which', 'who', 'will', 'should', 'can', 'me', 'my', 'our', 'we', 'i']);

// Words that end the leading noun phrase ("Coding agent that ...", "Python conventions for ...").
const PHRASE_BREAKS = new Set(['that', 'which', 'who', 'for', 'to', 'of', 'in', 'on', 'with', 'when', 'and', 'or', 'is', 'are', 'will', 'should', 'can', 'used', 'use', 'by']);
// Generic words dropped from skill names, so "Python coding conventions" becomes "python".
const SKILL_FILLER = new Set(['skill', 'coding', 'conventions', 'convention', 'guidelines', 'guideline', 'guide', 'rules', 'checklist', 'standards', 'instructions', 'playbook', 'best', 'practices']);

/**
 * Suggests a file name from a description. Uses the leading noun phrase when it is short
 * ("Coding agent that ..." -> "coding-agent"; a skill drops generic words such as "conventions").
 */
export function suggestName(description, kind = 'agent') {
	const words = String(description)
		.toLowerCase()
		.replace(/[^a-z0-9\s-]/g, ' , ')
		.split(/[\s-]+/)
		.filter(Boolean);
	const lead = [];
	for (const word of words) {
		if (word === ',' || PHRASE_BREAKS.has(word)) break;
		if (!['a', 'an', 'the'].includes(word)) lead.push(word);
	}
	const phrase = kind === 'skill' ? lead.filter(word => !SKILL_FILLER.has(word)) : lead;
	if (phrase.length > 0 && lead.length <= 4) return phrase.join('-').slice(0, 64).replace(/-+$/, '');
	const fallback = words.filter(word => word !== ',' && !STOP_WORDS.has(word) && !(kind === 'skill' && SKILL_FILLER.has(word)));
	const name = fallback.slice(0, 3).join('-').slice(0, 64).replace(/-+$/, '');
	return name || 'new-item';
}

/** Updates the generated title line ("You are the **X**" / "# X") when a draft is renamed. */
export function retitleBody(kind, body, oldName, newName) {
	if (!oldName || oldName === newName) return body;
	const from = titleCase(oldName);
	const to = titleCase(newName) || 'New Item';
	if (kind === 'agent') return body.replace(`You are the **${from}**`, `You are the **${to}**`);
	return body.replace(new RegExp(`^# ${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), `# ${to}`);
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

// Template lines from defaultBody that must be replaced before a file is worth writing.
const PLACEHOLDER_LINES = [
	'Describe what this agent owns.',
	'Describe what this skill does and when to use it.',
	'- Describe the trigger for this skill.',
	'1. First step.',
	'2. Second step.',
	'- What the skill returns.',
];

/** Returns the template placeholder lines still present in a body. */
export function findPlaceholders(body) {
	const lines = new Set(String(body).replace(/\r\n/g, '\n').split('\n').map(line => line.trim()));
	return PLACEHOLDER_LINES.filter(line => lines.has(line));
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
 *   frontmatterKeys?: string[], duplicateOf?: string, delegatedBy?: string[], agentInvocable?: Record<string, boolean>, exporting?: boolean,
 *   draftSkillNames?: string[], draftAgentNames?: string[] }} context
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
	const placeholders = findPlaceholders(fields.body);
	if (placeholders.length > 0) {
		exportProblem('body', `Instructions still contain template placeholder text: ${placeholders.map(line => `"${line}"`).join(', ')}.`, 'Replace each placeholder line with real instructions for this item.');
	}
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
		// A reference to an unsynced draft is not "missing": it only needs syncing.
		const splitMissing = (names, known, drafts = []) => {
			const absent = names.filter(name => !known.includes(name));
			return { drafts: absent.filter(name => drafts.includes(name)), missing: absent.filter(name => !drafts.includes(name)) };
		};
		if (context.skillNames) {
			const { drafts, missing } = splitMissing(fields.skills, context.skillNames, context.draftSkillNames);
			if (drafts.length > 0) warn('skills', `Skill(s) ${drafts.join(', ')} are drafts and not synced yet, so their SKILL.md does not exist.`, `Review & sync the ${drafts.join(', ')} draft(s) too.`);
			if (missing.length > 0) warn('skills', `Skill(s) not found in .github/skills: ${missing.join(', ')}.`, 'Create the skill, or untick it.');
		}
		const delegates = fields.agents ?? [];
		if (delegates.includes(fields.name)) error('agents', 'An agent cannot list itself as a subagent.', 'Remove it from "Delegates to".');
		if (context.agentNames) {
			const { drafts, missing } = splitMissing(delegates, context.agentNames, context.draftAgentNames);
			if (drafts.length > 0) warn('agents', `Delegate agent(s) ${drafts.join(', ')} are drafts and not synced yet.`, `Review & sync the ${drafts.join(', ')} draft(s) too.`);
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
		validateWorkflowFields(fields, context, { error, warn, exportProblem });
	}
	return result;
}

/** Checks Canvas workflow fields (link kinds, hand-offs, role contract) and the edit scope of one agent. */
function validateWorkflowFields(fields, context, { error, warn, exportProblem }) {
	const delegates = fields.agents ?? [];
	const links = fields.links ?? {};
	for (const [name, link] of Object.entries(links)) {
		if (!delegates.includes(name)) warn('workflow', `Link settings for "${name}" are ignored: it is not a delegate.`, 'Connect the agent first, or clear its link settings.');
		if (!LINK_KINDS.includes(link?.kind)) error('workflow', `Unknown link kind "${link?.kind}" for ${name}. Use: ${LINK_KINDS.join(', ')}.`, 'Pick a link kind from the list.');
		if (link?.kind === 'on-fail' && !link.maxLoops) warn('workflow', `The on-fail link to ${name} has no loop limit, so a failing fix loop could repeat forever.`, `Set "Max loops" (1-${MAX_LOOPS_LIMIT}) for this link.`);
		if (link?.maxLoops !== undefined && (!Number.isInteger(link.maxLoops) || link.maxLoops < 1 || link.maxLoops > MAX_LOOPS_LIMIT)) {
			error('workflow', `Max loops for ${name} must be a whole number from 1 to ${MAX_LOOPS_LIMIT}.`, 'Fix the loop limit.');
		}
		if (link?.maxLoops !== undefined && link.kind !== 'on-fail') warn('workflow', `Max loops for ${name} only applies to on-fail links.`, 'Clear it, or make the link on-fail.');
	}
	const parallel = delegates.filter(name => links[name]?.kind === 'parallel');
	if (parallel.length === 1) warn('workflow', `Only ${parallel[0]} is marked parallel; parallel work needs at least two independent delegates.`, 'Mark a second independent delegate parallel, or use "next".');
	for (const step of fields.handoffs ?? []) {
		if (context.stepNames && !context.stepNames.includes(step)) error('workflow', `Hand-off to unknown workflow step "${step}".`, 'Create the step on the flow board, or remove the hand-off.');
	}
	const contract = fields.contract;
	if (contract) {
		for (const key of ['outputWords', 'tokenBudget']) {
			if (contract[key] !== undefined && (!Number.isInteger(contract[key]) || contract[key] < 1)) error('contract', `${key === 'outputWords' ? 'Output word limit' : 'Token budget'} must be a positive whole number.`, 'Fix the number or clear it.');
		}
		for (const key of ['inputs', 'output', 'checks', 'stop']) {
			if (String(contract[key] ?? '').length > CONTRACT_TEXT_LIMIT) warn('contract', `Role contract "${key}" is longer than ${CONTRACT_TEXT_LIMIT} characters; it is loaded on every run.`, 'Keep each contract line short.');
		}
	}
	const scope = fields.editScope ?? [];
	for (const glob of scope) {
		if (!EDIT_SCOPE_GLOB.test(glob) || glob.split('/').includes('..') || glob.startsWith('/')) {
			error('editScope', `Edit scope "${glob}" is not a repository-relative glob (letters, digits, _ . - / * ? only).`, 'Use paths such as "backend/src/**" or "portal/app/*.tsx".');
		}
	}
	if (scope.length > 0) {
		const tools = fields.tools === null ? null : normalizeTools(fields.tools).map(tool => tool.toLowerCase());
		if (tools && !tools.includes('edit') && !tools.includes('*')) warn('editScope', 'Edit scope has no effect: this agent has no edit tool.', 'Tick the edit tool, or clear the edit scope.');
		if (tools === null || tools.includes('execute') || tools.includes('*')) {
			warn('editScope', 'The execute tool can change files outside the edit scope; the hook only checks edit tools.', 'Untick execute if the agent does not need a terminal, and keep reviewing diffs.');
		}
		if (context.hookScriptExists === false) exportProblem('editScope', `Edit scope needs ${EDIT_SCOPE_SCRIPT}, which is missing.`, 'Restore the hook script from the repository.');
	}
	if (context.mcpServers) {
		for (const tool of fields.tools ?? []) {
			const server = tool.includes('/') ? tool.split('/')[0] : null;
			if (!server || COPILOT_HARNESS.localOnlyTools[tool.toLowerCase()]) continue;
			if (!context.mcpServers.includes(server)) {
				warn('tools', `MCP server "${server}" (tool ${tool}) is not in .vscode/mcp.json.`, 'Add the server to .vscode/mcp.json, check it is configured for your user, or remove the tool.');
				continue;
			}
			const discovered = context.mcpTools?.[server];
			const toolName = tool.slice(server.length + 1);
			if (discovered?.status === 'ok' && toolName !== '*' && !discovered.tools.includes(toolName)) {
				warn('tools', `MCP server "${server}" did not list a tool named "${toolName}" when discovered (${discovered.discoveredAt}).`,
					`Pick a discovered ${server}/… tool, use ${server}/*, or run "Discover MCP tools" again if the server changed.`);
			}
		}
	}
}

/** Warns when an agent's estimated context exceeds its role-contract token budget. */
export function checkTokenBudget(validation, contract, tokens) {
	if (contract?.tokenBudget && tokens > contract.tokenBudget) {
		addDiagnostic(validation, 'warning', 'contract', `Estimated context ≈${tokens.toLocaleString('en-US')} tokens is over this agent's budget of ${contract.tokenBudget.toLocaleString('en-US')}.`,
			'Shorten the instructions, drop unneeded skills, or move shared rules into AGENTS.md.');
	}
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
