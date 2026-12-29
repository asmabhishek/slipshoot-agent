import fs from 'node:fs/promises';
import path from 'node:path';

const SKIP_DIRS = new Set([
	'.git',
	'.next',
	'.venv',
	'__pycache__',
	'coverage',
	'dist',
	'node_modules',
	'out',
	'venv',
]);
const MAX_DIRECTORIES = 12000;
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 512 * 1024;
function toPosix(value) {
	return value.split(path.sep).join('/');
}

function parseFrontmatter(text) {
	const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	if (!match) return {};
	const result = {};
	for (const line of match[1].split(/\r?\n/)) {
		const field = line.match(/^([A-Za-z][\w-]*):\s*(.*?)\s*$/);
		if (!field) continue;
		result[field[1].toLowerCase()] = field[2].replace(/^(['"])(.*)\1$/, '$2');
	}
	return result;
}

function classify(relativePath, content = '') {
	const normalized = toPosix(relativePath);
	const lower = normalized.toLowerCase();
	const basename = path.posix.basename(lower);

	if (
		/(^|\/)(\.github\/agents|\.claude\/agents|\.agents\/agents)\/.+\.md$/.test(lower)
	) {
		return 'agent';
	}
	if (
		/(^|\/)(\.github\/skills|\.claude\/skills|\.agents\/skills)\/.+\/skill\.md$/.test(lower)
	) {
		return 'skill';
	}
	if (
		basename === 'agents.md' ||
		basename === 'copilot-instructions.md' ||
		/\.instructions\.md$/.test(lower) ||
		/(^|\/)\.claude\/claude\.md$/.test(lower)
	) {
		return 'instruction';
	}
	if (
		/(^|\/)(\.github\/hooks|\.claude\/hooks|\.agents\/hooks|\.vscode\/hooks)\//.test(lower) ||
		(
			/(^|\/)\.claude\/settings(?:\.local)?\.json$/.test(lower) &&
			/"hooks"\s*:/.test(content)
		)
	) {
		return 'hook';
	}
	if (
		basename === 'copilot-instructions.md' ||
		/(^|\/)\.claude\/claude\.md$/.test(lower) ||
		/(^|\/)\.claude\/settings(?:\.local)?\.json$/.test(lower) ||
		/(^|\/)\.vscode\/settings\.json$/.test(lower)
	) {
		return 'instruction';
	}
	return null;
}

function titleFrom(relativePath, metadata, kind) {
	if (metadata.name) return metadata.name;
	const basename = path.posix.basename(toPosix(relativePath));
	if (kind === 'skill') return path.posix.basename(path.posix.dirname(toPosix(relativePath)));
	if (kind === 'agent') return basename.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '');
	if (kind === 'hook') return basename;
	return basename;
}

function descriptionFrom(text, metadata) {
	if (metadata.description) return metadata.description;
	const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
	const paragraph = body.split(/\r?\n\s*\r?\n/).find(item => item.trim() && !item.trim().startsWith('#'));
	return (paragraph ?? body).replace(/\s+/g, ' ').trim().slice(0, 320);
}

function aliasesFor(node) {
	const aliases = new Set([node.title.toLowerCase(), path.posix.basename(node.path).toLowerCase()]);
	if (node.kind === 'skill') {
		aliases.add(path.posix.basename(path.posix.dirname(node.path)).toLowerCase());
	}
	if (node.kind === 'agent') {
		aliases.add(path.posix.basename(node.path).replace(/\.agent\.md$/i, '').replace(/\.md$/i, '').toLowerCase());
	}
	return [...aliases].filter(alias => alias.length >= 4);
}

function findEdges(nodes) {
	const edges = [];
	const seen = new Set();
	const aliasCounts = new Map();
	for (const node of nodes) {
		for (const alias of aliasesFor(node)) {
			aliasCounts.set(alias, (aliasCounts.get(alias) ?? 0) + 1);
		}
	}
	for (const source of nodes) {
		const content = source.content.toLowerCase();
		for (const target of nodes) {
			if (source.id === target.id) continue;
			const aliases = aliasesFor(target).filter(alias => aliasCounts.get(alias) === 1);
			const matched = aliases.some(alias => {
				const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(content);
			});
			if (!matched) continue;
			const key = `${source.id}->${target.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			edges.push({ from: source.id, to: target.id, label: 'mentions' });
		}
	}
	return edges;
}

async function collectRelevantFiles(root) {
	const files = [];
	const stack = [root];
	let visitedDirectories = 0;
	while (stack.length > 0) {
		const current = stack.pop();
		visitedDirectories += 1;
		if (visitedDirectories > MAX_DIRECTORIES) {
			throw new Error(`Harness scan exceeded ${MAX_DIRECTORIES} directories.`);
		}
		let entries;
		try {
			entries = await fs.readdir(current, { withFileTypes: true });
		} catch (error) {
			if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'EPERM') continue;
			throw error;
		}
		for (const entry of entries) {
			if (entry.isSymbolicLink()) continue;
			const fullPath = path.join(current, entry.name);
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name.toLowerCase())) stack.push(fullPath);
				continue;
			}
			if (!entry.isFile()) continue;
			const relativePath = path.relative(root, fullPath);
			if (classify(relativePath)) {
				files.push({ fullPath, relativePath });
				if (files.length > MAX_FILES) {
					throw new Error(`Harness scan exceeded ${MAX_FILES} relevant files.`);
				}
			}
		}
	}
	return files;
}

export async function buildHarnessMap(root) {
	const resolvedRoot = path.resolve(root);
	const files = await collectRelevantFiles(resolvedRoot);
	const nodes = [];
	for (const file of files) {
		const stat = await fs.stat(file.fullPath);
		if (stat.size > MAX_FILE_BYTES) {
			continue;
		}
		const content = await fs.readFile(file.fullPath, 'utf8');
		const kind = classify(file.relativePath, content);
		const metadata = parseFrontmatter(content);
		const relative = toPosix(file.relativePath);
		nodes.push({
			id: relative,
			kind,
			title: titleFrom(relative, metadata, kind),
			path: relative,
			description: descriptionFrom(content, metadata),
			content,
		});
	}

	const counts = { agent: 0, skill: 0, instruction: 0, hook: 0 };
	for (const node of nodes) counts[node.kind] += 1;

	return {
		root: resolvedRoot,
		scannedAt: new Date().toISOString(),
		counts,
		nodes: nodes.map(({ content: _content, ...node }) => node),
		edges: findEdges(nodes),
	};
}
