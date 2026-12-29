import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VALID_STATUSES, writeFileAtomic } from './markdown.mjs';

export const CANVAS_ID = 'specs-open-questions-board';
const STATE_FORMAT = 'specs-open-questions-board-state';
const STATE_VERSION = 1;

export function resolveCopilotHome() {
	if (process.env.COPILOT_HOME && process.env.COPILOT_HOME.length > 0) {
		return process.env.COPILOT_HOME;
	}
	return path.join(os.homedir(), '.copilot');
}

export function getStateFilePath() {
	return path.join(resolveCopilotHome(), 'extension-data', CANVAS_ID, 'state.json');
}

export function normalizeDomainKey(filePath) {
	const resolved = path.resolve(filePath);
	const normalized = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
	return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

export function defaultViewState() {
	return {
		status: 'All',
		part: 'All',
		tier: 'All',
		search: '',
		selectedId: '',
	};
}

function validateViewState(entry) {
	if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
		return false;
	}
	const validStatus = entry.status === 'All' || VALID_STATUSES.includes(entry.status);
	return (
		validStatus &&
		typeof entry.part === 'string' &&
		typeof entry.tier === 'string' &&
		typeof entry.search === 'string' &&
		typeof entry.selectedId === 'string'
	);
}

function validateStore(data) {
	if (!data || typeof data !== 'object' || Array.isArray(data)) {
		return false;
	}
	if (data.format !== STATE_FORMAT || data.version !== STATE_VERSION) {
		return false;
	}
	if (!data.files || typeof data.files !== 'object' || Array.isArray(data.files)) {
		return false;
	}
	for (const record of Object.values(data.files)) {
		if (!record || typeof record !== 'object' || typeof record.filePath !== 'string') {
			return false;
		}
		if (!validateViewState(record.view)) {
			return false;
		}
	}
	return true;
}

export async function readStore(stateFilePath = getStateFilePath()) {
	let raw;
	try {
		raw = await fs.readFile(stateFilePath, 'utf8');
	} catch (error) {
		if (error && error.code === 'ENOENT') {
			return { format: STATE_FORMAT, version: STATE_VERSION, files: {} };
		}
		const wrapped = new Error(`Unable to read extension state: ${error.message}`);
		wrapped.code = 'STORAGE_ERROR';
		throw wrapped;
	}

	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		const err = new Error(`Extension state file at "${stateFilePath}" contains invalid JSON.`);
		err.code = 'CORRUPT_STATE';
		throw err;
	}

	if (!validateStore(parsed)) {
		const err = new Error(
			`Extension state file at "${stateFilePath}" has an unrecognized format or version.`,
		);
		err.code = 'CORRUPT_STATE';
		throw err;
	}

	return parsed;
}

export async function getViewState(filePath, stateFilePath = getStateFilePath()) {
	const store = await readStore(stateFilePath);
	const key = normalizeDomainKey(filePath);
	const existing = store.files[key];
	if (!existing) {
		return defaultViewState();
	}
	return { ...defaultViewState(), ...existing.view };
}

export async function saveViewState(filePath, partialView, stateFilePath = getStateFilePath()) {
	const store = await readStore(stateFilePath);
	const key = normalizeDomainKey(filePath);
	const current = store.files[key]?.view ?? defaultViewState();
	const nextView = {
		status: partialView.status ?? current.status,
		part: partialView.part ?? current.part,
		tier: partialView.tier ?? current.tier,
		search: partialView.search ?? current.search,
		selectedId: partialView.selectedId ?? current.selectedId,
	};

	if (!validateViewState(nextView)) {
		const err = new Error('Invalid view filter state.');
		err.code = 'INVALID_INPUT';
		throw err;
	}

	store.files[key] = {
		filePath: path.resolve(filePath),
		updatedAt: new Date().toISOString(),
		view: nextView,
	};

	await fs.mkdir(path.dirname(stateFilePath), { recursive: true });
	await writeFileAtomic(stateFilePath, `${JSON.stringify(store, null, 2)}\n`);
	return nextView;
}
