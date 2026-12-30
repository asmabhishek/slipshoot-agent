// Requirement Intake Harness data contract (specs/Requirement_Intake_Harness.md section 4).
// One module reads requirements, open questions and stories, resolves links and computes gaps,
// readiness and delivery waves. The canvas, validate.mjs and backfill.mjs all use it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSeparatorRow, parseOpenQuestionsMarkdown, splitTableRow } from '../open-questions-board/markdown.mjs';

export const CONFIG_FILE = '.github/requirements-harness.json';

export const DEFAULT_CONFIG = {
	requirementsFile: 'specs/Requirements.md',
	openQuestionsFile: 'specs/Open_Questions.md',
	storiesFile: '',
	idPrefixes: { requirement: ['FR-', 'NFR-'], question: 'OQ-', story: 'FND-' },
	tags: {
		type: ['foundational', 'feature', 'validation', 'non-functional', 'change'],
		area: ['config', 'infra', 'secrets', 'data', 'api', 'ui', 'integration', 'security', 'observability'],
		stack: [],
	},
	lanes: ['foundational', 'feature', 'validation', 'non-functional', 'change'],
	openQuestionStatuses: ['Open'],
	blockingByDefault: true,
	stackSkills: {},
	backfill: { default: { type: 'feature', area: [] }, byPrefix: {}, byId: {} },
};

// severity "error" blocks readiness; integrity errors also fail validate.mjs (and CI).
export const GAPS = {
	'G-AC': { severity: 'error', integrity: false, label: 'No acceptance criteria' },
	'G-OQ': { severity: 'error', integrity: false, label: 'Blocking open question' },
	'G-SKILL': { severity: 'warning', integrity: false, label: 'Stack tag has no skill' },
	'G-TEST': { severity: 'warning', integrity: false, label: 'In progress or done without test evidence' },
	'G-NFR': { severity: 'warning', integrity: false, label: 'Sensitive area without a linked non-functional requirement' },
	'G-ORPHAN': { severity: 'warning', integrity: false, label: 'Not connected to the flow' },
	'G-LINK': { severity: 'error', integrity: true, label: 'Link to an unknown ID' },
	'G-CYCLE': { severity: 'error', integrity: true, label: 'Depends on forms a cycle' },
	'G-SECRET': { severity: 'error', integrity: true, label: 'Looks like a secret value' },
	'C-DUP': { severity: 'error', integrity: true, label: 'Duplicate ID' },
	'C-TAG': { severity: 'error', integrity: true, label: 'Unknown tag' },
	'C-VERSION': { severity: 'error', integrity: true, label: 'Version is not a positive integer' },
	'C-TYPE': { severity: 'warning', integrity: false, label: 'No Type column (run backfill.mjs)' },
};

export const HUMAN_STATUSES = ['approved', 'in-progress', 'done', 'changed'];
export const STATUSES = ['draft', 'has-open-questions', 'ready', ...HUMAN_STATUSES];
const SENSITIVE_AREAS = ['security', 'secrets', 'data', 'infra'];

const HEADER_FIELDS = {
	id: 'id',
	title: 'title',
	requirement: 'statement',
	statement: 'statement',
	phase: 'phase',
	priority: 'priority',
	type: 'type',
	area: 'area',
	stack: 'stack',
	status: 'status',
	'acceptance criteria': 'acceptanceCriteria',
	'open questions': 'openQuestions',
	'depends on': 'dependsOn',
	stories: 'stories',
	source: 'source',
	version: 'version',
	'last change': 'lastChange',
	tests: 'tests',
};

const SECRET_PATTERNS = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/,
	/\bAccountKey=[A-Za-z0-9+/=]{20,}/,
	/\b(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["']?[A-Za-z0-9_\-/+=]{16,}/i,
	/\bsk-[A-Za-z0-9]{20,}/,
	/\bgh[pousr]_[A-Za-z0-9]{30,}/,
	/\bAKIA[0-9A-Z]{16}\b/,
];

export function defaultRepoRoot() {
	return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

export async function loadConfig(root) {
	let raw = {};
	try {
		raw = JSON.parse(await fs.readFile(path.join(root, CONFIG_FILE), 'utf8'));
	} catch (error) {
		if (error.code !== 'ENOENT') throw new Error(`${CONFIG_FILE}: ${error.message}`);
	}
	return {
		...DEFAULT_CONFIG,
		...raw,
		idPrefixes: { ...DEFAULT_CONFIG.idPrefixes, ...raw.idPrefixes },
		tags: { ...DEFAULT_CONFIG.tags, ...raw.tags },
		backfill: { ...DEFAULT_CONFIG.backfill, ...raw.backfill },
	};
}

export function isEmptyValue(value) {
	return /^(?:—|–|-|n\/a|none)?$/i.test(String(value ?? '').replace(/\*\*/g, '').trim());
}

export function splitList(value) {
	if (isEmptyValue(value)) return [];
	return String(value)
		.split(/[,;]/)
		.map(item => item.replace(/\*\*/g, '').trim())
		.filter(item => !isEmptyValue(item));
}

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function asArray(value) {
	return Array.isArray(value) ? value : value ? [value] : [];
}

function idRegExp(prefixes) {
	const alternatives = asArray(prefixes).map(escapeRegExp).join('|');
	return new RegExp(`(?<![A-Za-z0-9-])(?:${alternatives})[A-Z0-9]+(?:-[A-Z0-9]+)*[a-z]?(?:/\\d+[a-z]?)*(?![A-Za-z0-9])`, 'g');
}

// "NFR-7/8" is shorthand for NFR-7 and NFR-8.
function expandShorthand(token) {
	const [base, ...more] = token.split('/');
	return [base, ...more.map(tail => base.replace(/\d+[a-z]?$/, tail))];
}

/**
 * Finds requirement, question and story IDs plus section references in free text.
 * Short story IDs ("GOV-3") resolve only when the full ID ("FND-GOV-3") exists.
 */
export function extractRefs(text, { config, storyIds = new Set(), bareSections = false }) {
	const refs = { requirements: new Set(), families: new Set(), questions: new Set(), stories: new Set(), sections: new Set() };
	let rest = String(text ?? '').replace(/\*\*/g, '');
	const take = (pattern, target) => {
		rest = rest.replace(pattern, match => {
			for (const id of expandShorthand(match)) target.add(id);
			return ' ';
		});
	};
	take(idRegExp(config.idPrefixes.requirement), refs.requirements);
	// A requirement token without digits ("FR-CON") names the whole group FR-CON-*.
	for (const id of refs.requirements) {
		if (!/\d/.test(id)) {
			refs.requirements.delete(id);
			refs.families.add(id);
		}
	}
	take(idRegExp(config.idPrefixes.question), refs.questions);
	take(idRegExp(config.idPrefixes.story), refs.stories);
	const storyPrefix = asArray(config.idPrefixes.story)[0] ?? '';
	rest = rest.replace(/(?<![A-Za-z0-9-])[A-Z]{2,6}-\d+[a-z]?(?![A-Za-z0-9])/g, match => {
		if (storyIds.has(storyPrefix + match)) {
			refs.stories.add(storyPrefix + match);
			return ' ';
		}
		return match;
	});
	for (const match of rest.matchAll(/§\s*(\d+(?:\.\d+)*)/g)) refs.sections.add(match[1]);
	if (bareSections) {
		for (const match of rest.matchAll(/(?<![\d.§A-Za-z-])(\d+(?:\.\d+)*)(?![\d.A-Za-z])/g)) refs.sections.add(match[1]);
	}
	return refs;
}

function cleanCell(value) {
	return String(value ?? '').replace(/\*\*/g, '').trim();
}

function shortTitle(statement) {
	const bold = /^\*\*(.+?)\*\*/.exec(String(statement ?? '').trim());
	if (bold) return bold[1].replace(/[.:]$/, '').trim();
	const plain = cleanCell(statement).replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
	const firstSentence = plain.split(/(?<=[.;])\s/)[0];
	return firstSentence.length > 90 ? `${firstSentence.slice(0, 87).trimEnd()}…` : firstSentence;
}

/** Finds Markdown tables whose header starts with "ID" and contains one of the given columns. */
export function findTables(lines, wantedColumns) {
	const tables = [];
	let section = '';
	let sectionTitle = '';
	for (let i = 0; i < lines.length; i += 1) {
		const heading = /^#{1,6}\s+(?:(\d+(?:\.\d+)*)\.?\s+)?(.*)$/.exec(lines[i]);
		if (heading) {
			section = heading[1] ?? '';
			sectionTitle = heading[2].replace(/\*\*\[[^\]]*\]\*\*/g, '').trim();
			continue;
		}
		const header = splitTableRow(lines[i]);
		if (!header || cleanCell(header[0]).toLowerCase() !== 'id' || !isSeparatorRow(lines[i + 1] ?? '')) continue;
		const columns = header.map(cell => cleanCell(cell).toLowerCase());
		if (!columns.some(column => wantedColumns.includes(column))) continue;
		const table = { headerLine: i, separatorLine: i + 1, rows: [], columns, section, sectionTitle };
		let j = i + 2;
		for (; j < lines.length; j += 1) {
			const cells = splitTableRow(lines[j]);
			if (!cells) break;
			table.rows.push({ line: j, cells });
		}
		tables.push(table);
		i = j - 1;
	}
	return tables;
}

export function parseRequirementsMarkdown(text, config) {
	const lines = text.split(/\r?\n/);
	const idPattern = new RegExp(`^${idRegExp(config.idPrefixes.requirement).source}$`);
	const requirements = [];
	const tables = findTables(lines, ['requirement', 'statement']);
	for (const table of tables) {
		for (const row of table.rows) {
			const id = cleanCell(row.cells[0]);
			if (!idPattern.test(id)) continue;
			const fields = {};
			table.columns.forEach((column, index) => {
				const key = HEADER_FIELDS[column];
				if (key) fields[key] = row.cells[index] ?? '';
			});
			const statement = fields.statement ?? '';
			const priority = cleanCell(fields.priority) || (/\bP\d\b/.exec(fields.phase ?? '') ?? [''])[0];
			requirements.push({
				id,
				kind: 'requirement',
				line: row.line + 1,
				section: table.section,
				sectionTitle: table.sectionTitle,
				title: cleanCell(fields.title) || shortTitle(statement),
				statement,
				phase: cleanCell(fields.phase),
				priority,
				type: cleanCell(fields.type).toLowerCase(),
				hasTypeColumn: table.columns.includes('type'),
				area: splitList(fields.area).map(tag => tag.toLowerCase()),
				stack: splitList(fields.stack).map(tag => tag.toLowerCase()),
				storedStatus: cleanCell(fields.status).toLowerCase(),
				acceptanceCriteria: isEmptyValue(fields.acceptanceCriteria) ? '' : cleanCell(fields.acceptanceCriteria),
				openQuestions: fields.openQuestions ?? '',
				dependsOn: fields.dependsOn ?? '',
				stories: fields.stories ?? '',
				source: cleanCell(fields.source),
				version: cleanCell(fields.version),
				lastChange: isEmptyValue(fields.lastChange) ? '' : cleanCell(fields.lastChange),
				tests: isEmptyValue(fields.tests) ? '' : cleanCell(fields.tests),
			});
		}
	}
	return { requirements, tables, lines, eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

export function parseStoriesMarkdown(text, config) {
	const lines = text.split(/\r?\n/);
	const idPattern = new RegExp(`^${idRegExp(config.idPrefixes.story).source}$`);
	const stories = [];
	for (const table of findTables(lines, ['story'])) {
		const col = name => table.columns.indexOf(name);
		for (const row of table.rows) {
			const id = cleanCell(row.cells[0]);
			if (!idPattern.test(id)) continue;
			const cell = name => (col(name) >= 0 ? row.cells[col(name)] ?? '' : '');
			stories.push({
				id,
				kind: 'story',
				line: row.line + 1,
				epic: table.sectionTitle,
				title: shortTitle(cell('story')),
				statement: cell('story'),
				acceptanceCriteria: isEmptyValue(cell('acceptance criteria')) ? '' : cleanCell(cell('acceptance criteria')),
				size: cleanCell(cell('size')),
				depends: cell('depends'),
				blockedBy: cell('blocked by'),
				traces: cell('traces'),
			});
		}
	}
	return { stories };
}

export function parseQuestionsMarkdown(text) {
	const parsed = parseOpenQuestionsMarkdown(text);
	const headers = new Map(
		parsed.parts.map(part => [part.key, (splitTableRow(parsed.lines[part.headerLine]) ?? []).map(c => cleanCell(c).toLowerCase())]),
	);
	const questions = parsed.questions.map(q => {
		const header = headers.get(q.partKey) ?? [];
		const cells = splitTableRow(parsed.lines[q.lineIndex]) ?? [];
		const extra = name => {
			const index = header.indexOf(name);
			return index >= 0 ? cleanCell(cells[index]) : '';
		};
		const blocking = extra('blocking').toLowerCase();
		return {
			id: cleanCell(q.id),
			kind: 'question',
			line: q.lineIndex + 1,
			part: q.partLabel,
			title: shortTitle(q.question),
			statement: q.question,
			recommendedDefault: q.recommendedDefault,
			blocks: q.blocks,
			updateOnResolution: q.updateOnResolution,
			status: cleanCell(q.status),
			answer: q.answer,
			blocking: blocking === 'yes' ? true : blocking === 'no' ? false : null,
			owner: extra('owner'),
			raisedBy: extra('raised by'),
		};
	});
	return { questions };
}

async function readOptional(root, relPath) {
	if (!relPath) return null;
	try {
		return await fs.readFile(path.join(root, relPath), 'utf8');
	} catch (error) {
		if (error.code === 'ENOENT') return null;
		throw error;
	}
}

async function listSkills(root) {
	try {
		const entries = await fs.readdir(path.join(root, '.github', 'skills'), { withFileTypes: true });
		return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
	} catch {
		return [];
	}
}

/** Reads every configured source file and returns the analysed requirement flow. */
export async function loadRequirementFlow(root = defaultRepoRoot()) {
	const config = await loadConfig(root);
	const missing = [];
	const requirementsText = await readOptional(root, config.requirementsFile);
	if (requirementsText === null) missing.push(config.requirementsFile);
	const questionsText = await readOptional(root, config.openQuestionsFile);
	const storiesText = await readOptional(root, config.storiesFile);
	const { requirements } = requirementsText ? parseRequirementsMarkdown(requirementsText, config) : { requirements: [] };
	const { questions } = questionsText ? parseQuestionsMarkdown(questionsText) : { questions: [] };
	const { stories } = storiesText ? parseStoriesMarkdown(storiesText, config) : { stories: [] };
	const flow = analyseFlow({ requirements, questions, stories, skills: await listSkills(root), config });
	return {
		...flow,
		files: {
			requirements: config.requirementsFile,
			questions: questionsText === null ? null : config.openQuestionsFile,
			stories: storiesText === null ? null : config.storiesFile,
		},
		missing,
	};
}

/**
 * Builds nodes, typed links, gaps, status and delivery waves (section 4.7).
 * Links may be written on either side (requirement or question/story); both are merged.
 */
export function analyseFlow({ requirements, questions, stories, skills = [], config }) {
	const nodes = new Map();
	const links = [];
	const linkKeys = new Set();
	const addGap = (node, code, message) => node.gaps.push({ code, message, ...GAPS[code] });
	const addLink = (from, to, kind, via = 'id') => {
		const key = `${from}|${to}|${kind}`;
		if (linkKeys.has(key) || from === to) return;
		linkKeys.add(key);
		links.push({ from, to, kind, via });
	};

	const register = (item, extra) => {
		if (nodes.has(item.id)) {
			addGap(nodes.get(item.id), 'C-DUP', `${item.id} is defined more than once (line ${item.line}).`);
			return null;
		}
		const node = { ...item, ...extra, gaps: [] };
		nodes.set(item.id, node);
		return node;
	};

	const lanes = config.lanes ?? DEFAULT_CONFIG.lanes;
	for (const requirement of requirements) {
		register(requirement, { lane: lanes.includes(requirement.type) ? requirement.type : 'unclassified' });
	}
	for (const question of questions) register(question, { lane: 'questions' });
	for (const story of stories) register(story, { lane: 'stories' });

	const storyIds = new Set(stories.map(story => story.id));
	const sectionIndex = new Map();
	for (const requirement of requirements) {
		if (!requirement.section) continue;
		if (!sectionIndex.has(requirement.section)) sectionIndex.set(requirement.section, []);
		sectionIndex.get(requirement.section).push(requirement.id);
	}
	const refsOf = (text, options = {}) => extractRefs(text, { config, storyIds, ...options });
	const isOpen = question => (config.openQuestionStatuses ?? ['Open']).includes(question.status);
	const isBlocking = question => isOpen(question) && (question.blocking ?? config.blockingByDefault);
	const questionLinkKind = question => (isOpen(question) ? 'blocked-by' : 'decided-by');
	const requireKnown = (node, id, column) => {
		if (nodes.has(id)) return true;
		addGap(node, 'G-LINK', `${column} refers to ${id}, which does not exist.`);
		return false;
	};
	const linkFamilies = (node, families, link) => {
		for (const family of families) {
			const members = requirements.filter(requirement => requirement.id.startsWith(`${family}-`));
			if (members.length === 0) addGap(node, 'G-LINK', `${family} names no requirement group.`);
			for (const member of members) link(member.id);
		}
	};

	const tagSets = Object.fromEntries(Object.entries(config.tags).map(([key, values]) => [key, new Set(values)]));
	for (const requirement of requirements) {
		const node = nodes.get(requirement.id);
		if (!requirement.hasTypeColumn) addGap(node, 'C-TYPE', 'The requirement table has no Type column.');
		else if (!tagSets.type.has(requirement.type)) addGap(node, 'C-TAG', `Unknown type "${requirement.type || '(empty)'}".`);
		for (const tag of requirement.area) if (!tagSets.area.has(tag)) addGap(node, 'C-TAG', `Unknown area "${tag}".`);
		for (const tag of requirement.stack) if (!tagSets.stack.has(tag)) addGap(node, 'C-TAG', `Unknown stack "${tag}".`);
		if (requirement.version && !/^[1-9]\d*$/.test(requirement.version)) addGap(node, 'C-VERSION', `Version "${requirement.version}".`);

		for (const id of refsOf(requirement.dependsOn).requirements) {
			if (requireKnown(node, id, 'Depends on')) addLink(requirement.id, id, 'depends-on');
		}
		for (const id of refsOf(requirement.openQuestions).questions) {
			if (requireKnown(node, id, 'Open questions')) addLink(requirement.id, id, questionLinkKind(nodes.get(id)));
		}
		for (const id of refsOf(requirement.stories).stories) {
			if (requireKnown(node, id, 'Stories')) addLink(id, requirement.id, 'refines');
		}
		for (const tag of requirement.stack) {
			const stackId = `stack:${tag}`;
			if (!nodes.has(stackId)) nodes.set(stackId, { id: stackId, kind: 'stack', lane: 'stack', title: tag, gaps: [] });
			addLink(requirement.id, stackId, 'uses-stack');
			const skill = config.stackSkills?.[tag] ?? (skills.includes(tag) ? tag : null);
			if (skill && skills.includes(skill)) {
				const skillId = `skill:${skill}`;
				if (!nodes.has(skillId)) nodes.set(skillId, { id: skillId, kind: 'skill', lane: 'stack', title: skill, gaps: [] });
				addLink(stackId, skillId, 'covered-by');
			} else {
				addGap(node, 'G-SKILL', `No skill covers stack "${tag}".`);
			}
		}
	}

	for (const question of questions) {
		const node = nodes.get(question.id);
		if (!node) continue;
		const refs = refsOf(`${question.blocks} ${question.updateOnResolution}`);
		for (const id of refs.requirements) {
			if (requireKnown(node, id, 'Blocks / Update on resolution')) addLink(id, question.id, questionLinkKind(question));
		}
		for (const id of refs.stories) {
			if (requireKnown(node, id, 'Blocks')) addLink(id, question.id, questionLinkKind(question));
		}
		for (const section of refs.sections) {
			for (const id of sectionIndex.get(section) ?? []) addLink(id, question.id, questionLinkKind(question), 'section');
		}
		linkFamilies(node, refs.families, id => addLink(id, question.id, questionLinkKind(question), 'group'));
		for (const id of refsOf(question.raisedBy).questions) {
			if (requireKnown(node, id, 'Raised by')) addLink(id, question.id, 'raised');
		}
	}

	for (const story of stories) {
		const node = nodes.get(story.id);
		if (!node) continue;
		for (const id of refsOf(story.depends).stories) {
			if (requireKnown(node, id, 'Depends')) addLink(story.id, id, 'depends-on');
		}
		for (const id of refsOf(story.blockedBy).questions) {
			if (requireKnown(node, id, 'Blocked by')) addLink(story.id, id, questionLinkKind(nodes.get(id)));
		}
		const traces = refsOf(story.traces, { bareSections: true });
		for (const id of traces.requirements) {
			if (requireKnown(node, id, 'Traces')) addLink(story.id, id, 'refines');
		}
		for (const section of traces.sections) {
			for (const id of sectionIndex.get(section) ?? []) addLink(story.id, id, 'refines', 'section');
		}
		linkFamilies(node, traces.families, id => addLink(story.id, id, 'refines', 'group'));
	}

	for (const node of nodes.values()) {
		const text = [node.statement, node.acceptanceCriteria, node.answer, node.recommendedDefault, node.source]
			.filter(Boolean)
			.join('\n');
		if (SECRET_PATTERNS.some(pattern => pattern.test(text))) addGap(node, 'G-SECRET', 'A field looks like it contains a secret value.');
	}

	const outgoing = id => links.filter(link => link.from === id);
	const linked = id => links.filter(link => link.from === id || link.to === id);
	const dependencies = id => outgoing(id).filter(link => link.kind === 'depends-on' && nodes.get(link.to)?.kind === 'requirement').map(link => link.to);

	const cyclic = findCycles(requirements.map(r => r.id), dependencies);
	for (const id of cyclic) addGap(nodes.get(id), 'G-CYCLE', 'Part of a Depends on cycle.');

	const waveCache = new Map();
	const waveOf = id => {
		if (cyclic.has(id)) return null;
		if (waveCache.has(id)) return waveCache.get(id);
		const deps = dependencies(id).map(waveOf);
		const wave = deps.includes(null) ? null : 1 + Math.max(0, ...deps);
		waveCache.set(id, wave);
		return wave;
	};

	const reachesFoundational = (id, seen = new Set()) => {
		if (seen.has(id)) return false;
		seen.add(id);
		return dependencies(id).some(dep => nodes.get(dep)?.type === 'foundational' || reachesFoundational(dep, seen));
	};

	for (const requirement of requirements) {
		const node = nodes.get(requirement.id);
		if (!node || node.kind !== 'requirement') continue;
		node.wave = waveOf(requirement.id);
		const storyLinks = links.filter(link => link.to === requirement.id && link.kind === 'refines' && link.via === 'id');
		const storyHasCriteria = storyLinks.some(link => nodes.get(link.from)?.acceptanceCriteria);
		if (!requirement.acceptanceCriteria && !storyHasCriteria) addGap(node, 'G-AC', 'No acceptance criteria on the requirement or a story that names it.');
		const blockers = linked(requirement.id)
			.filter(link => link.via === 'id')
			.map(link => nodes.get(link.from === requirement.id ? link.to : link.from))
			.filter(other => other?.kind === 'question' && isBlocking(other));
		for (const question of blockers) addGap(node, 'G-OQ', `${question.id} is open and blocking.`);
		if (requirement.type === 'feature') {
			if (requirement.area.some(area => SENSITIVE_AREAS.includes(area)) && !dependencies(requirement.id).some(dep => nodes.get(dep)?.type === 'non-functional')) {
				addGap(node, 'G-NFR', `Touches ${requirement.area.filter(a => SENSITIVE_AREAS.includes(a)).join(', ')} but depends on no non-functional requirement.`);
			}
			if (!reachesFoundational(requirement.id)) addGap(node, 'G-ORPHAN', 'No Depends on path to a foundational requirement.');
		}
		if (['in-progress', 'done'].includes(requirement.storedStatus) && !requirement.tests) addGap(node, 'G-TEST', 'No Tests evidence.');
		node.status = HUMAN_STATUSES.includes(requirement.storedStatus)
			? requirement.storedStatus
			: node.gaps.some(gap => gap.code === 'G-OQ')
				? 'has-open-questions'
				: node.gaps.some(gap => gap.severity === 'error')
					? 'draft'
					: 'ready';
	}
	for (const node of nodes.values()) {
		if ((node.kind === 'question' || node.kind === 'story') && linked(node.id).length === 0) addGap(node, 'G-ORPHAN', 'Linked to nothing.');
	}

	return { config, nodes: [...nodes.values()], links, summary: summarise(nodes, links, lanes) };
}

function findCycles(ids, dependencies) {
	const cyclic = new Set();
	const state = new Map();
	const stack = [];
	const visit = id => {
		state.set(id, 'active');
		stack.push(id);
		for (const dep of dependencies(id)) {
			if (state.get(dep) === 'active') {
				for (const member of stack.slice(stack.indexOf(dep))) cyclic.add(member);
			} else if (!state.has(dep)) {
				visit(dep);
			}
		}
		stack.pop();
		state.set(id, 'done');
	};
	for (const id of ids) if (!state.has(id)) visit(id);
	return cyclic;
}

function summarise(nodes, links, lanes) {
	const all = [...nodes.values()];
	const requirements = all.filter(node => node.kind === 'requirement');
	const count = (items, key) => items.reduce((acc, item) => ((acc[key(item)] = (acc[key(item)] ?? 0) + 1), acc), {});
	const gaps = all.flatMap(node => node.gaps.map(gap => ({ ...gap, node: node.id })));
	return {
		counts: count(all, node => node.kind),
		status: count(requirements, node => node.status),
		lanes: count(requirements, node => node.lane),
		laneOrder: [...lanes, 'unclassified'],
		waves: count(requirements.filter(node => node.wave), node => `wave ${node.wave}`),
		gaps: count(gaps, gap => gap.code),
		integrityErrors: gaps.filter(gap => gap.integrity && gap.severity === 'error'),
		readinessErrors: gaps.filter(gap => !gap.integrity && gap.severity === 'error').length,
		warnings: gaps.filter(gap => gap.severity === 'warning').length,
		links: count(links, link => link.kind),
	};
}

/** Upstream (what it needs) and downstream (what needs it) IDs reachable from a node, for Trace. */
export function traceFrom(id, links) {
	const walk = (start, next) => {
		const seen = new Set();
		const queue = [start];
		while (queue.length) {
			const current = queue.shift();
			for (const other of next(current)) {
				if (!seen.has(other) && other !== start) {
					seen.add(other);
					queue.push(other);
				}
			}
		}
		return [...seen];
	};
	return {
		upstream: walk(id, current => links.filter(link => link.from === current).map(link => link.to)),
		downstream: walk(id, current => links.filter(link => link.to === current).map(link => link.from)),
	};
}
