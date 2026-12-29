// Private storage under ~/.copilot/extension-data/slipshoot-agent-builder/: drafts.json (keyed by repository path) and ui-prefs.json.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from './catalog.mjs';

export const CANVAS_ID = 'slipshoot-agent-builder';
const FORMAT = 'slipshoot-agent-builder-drafts';
const VERSION = 1;

export function resolveCopilotHome() {
	return process.env.COPILOT_HOME && process.env.COPILOT_HOME.length > 0
		? process.env.COPILOT_HOME
		: path.join(os.homedir(), '.copilot');
}

export function defaultDraftsPath() {
	return path.join(resolveCopilotHome(), 'extension-data', CANVAS_ID, 'drafts.json');
}

export function repoKey(root) {
	const resolved = path.resolve(root);
	const normalized = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
	return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

function storageError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

function isDraft(draft) {
	const f = draft?.fields;
	return (
		draft &&
		typeof draft.id === 'string' &&
		(draft.kind === 'agent' || draft.kind === 'skill') &&
		(draft.sourcePath === null || typeof draft.sourcePath === 'string') &&
		f &&
		typeof f.name === 'string' &&
		typeof f.description === 'string' &&
		typeof f.body === 'string' &&
		Array.isArray(f.model) &&
		Array.isArray(f.skills) &&
		(f.agents === undefined || Array.isArray(f.agents)) &&
		(draft.position === undefined || (Number.isFinite(draft.position?.x) && Number.isFinite(draft.position?.y))) &&
		Array.isArray(f.sdlc) &&
		(f.tools === null || Array.isArray(f.tools)) &&
		typeof f.userInvocable === 'boolean' &&
		typeof f.modelInvocable === 'boolean'
	);
}

function isStore(data) {
	if (!data || typeof data !== 'object' || data.format !== FORMAT || data.version !== VERSION) return false;
	if (!data.repos || typeof data.repos !== 'object' || Array.isArray(data.repos)) return false;
	return Object.values(data.repos).every(
		repo => repo && typeof repo.root === 'string' && repo.drafts && typeof repo.drafts === 'object' && Object.values(repo.drafts).every(isDraft),
	);
}

// Drafts saved before subagent support have no "agents" list.
function withDefaults(draft) {
	return draft.fields.agents ? draft : { ...draft, fields: { ...draft.fields, agents: [] } };
}

export function createDraftStore(root, filePath = defaultDraftsPath()) {
	const key = repoKey(root);

	async function readStore() {
		let raw;
		try {
			raw = await fs.readFile(filePath, 'utf8');
		} catch (error) {
			if (error?.code === 'ENOENT') return { format: FORMAT, version: VERSION, repos: {} };
			throw storageError('STORAGE_ERROR', `Unable to read drafts: ${error.message}`);
		}
		let data;
		try {
			data = JSON.parse(raw);
		} catch {
			throw storageError('CORRUPT_STATE', `Drafts file "${filePath}" is not valid JSON. Fix or remove it.`);
		}
		if (!isStore(data)) throw storageError('CORRUPT_STATE', `Drafts file "${filePath}" has an unrecognized format or version.`);
		return data;
	}

	async function mutate(change) {
		const store = await readStore();
		const repo = store.repos[key] ?? { root: path.resolve(root), drafts: {} };
		const result = change(repo.drafts);
		store.repos[key] = repo;
		try {
			await writeFileAtomic(filePath, `${JSON.stringify(store, null, 2)}\n`);
		} catch (error) {
			throw storageError('STORAGE_ERROR', `Unable to save drafts: ${error.message}`);
		}
		return result;
	}

	return {
		filePath,
		async list() {
			const store = await readStore();
			return Object.values(store.repos[key]?.drafts ?? {}).map(withDefaults).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		},
		async get(id) {
			const store = await readStore();
			const draft = store.repos[key]?.drafts?.[id];
			return draft ? withDefaults(draft) : null;
		},
		async put(draft) {
			return mutate(drafts => {
				drafts[draft.id] = draft;
				return draft;
			});
		},
		async remove(id) {
			return mutate(drafts => {
				const existed = Boolean(drafts[id]);
				delete drafts[id];
				return existed;
			});
		},
	};
}

// ---------- UI preferences (panel open state, widths, inspector tab) ----------

export const DEFAULT_PREFS = Object.freeze({
	left: { open: true, width: 260 },
	right: { open: true, width: 380 },
	inspectorTab: 'properties',
});
const PANEL_WIDTH = { left: [180, 520], right: [280, 720] };
const INSPECTOR_TABS = ['properties', 'preview', 'checks', 'tokens'];

export function defaultPrefsPath() {
	return path.join(resolveCopilotHome(), 'extension-data', CANVAS_ID, 'ui-prefs.json');
}

/** Keeps only known keys with sane values; anything else falls back to the defaults. */
export function sanitizePrefs(input, base = DEFAULT_PREFS) {
	const panel = side => {
		const value = input?.[side];
		const [min, max] = PANEL_WIDTH[side];
		const width = Number(value?.width);
		return {
			open: typeof value?.open === 'boolean' ? value.open : base[side].open,
			width: Number.isFinite(width) ? Math.round(Math.min(max, Math.max(min, width))) : base[side].width,
		};
	};
	return {
		left: panel('left'),
		right: panel('right'),
		inspectorTab: INSPECTOR_TABS.includes(input?.inspectorTab) ? input.inspectorTab : base.inspectorTab,
	};
}

/** Stores UI preferences server-side: the canvas page runs on a random port, so browser storage does not persist. */
export function createPrefsStore(filePath = defaultPrefsPath()) {
	async function read() {
		try {
			return sanitizePrefs(JSON.parse(await fs.readFile(filePath, 'utf8')));
		} catch {
			return sanitizePrefs(null);
		}
	}
	return {
		filePath,
		read,
		async write(input) {
			const next = sanitizePrefs(input, await read());
			try {
				await writeFileAtomic(filePath, `${JSON.stringify(next, null, 2)}\n`);
			} catch (error) {
				throw storageError('STORAGE_ERROR', `Unable to save UI preferences: ${error.message}`);
			}
			return next;
		},
	};
}
