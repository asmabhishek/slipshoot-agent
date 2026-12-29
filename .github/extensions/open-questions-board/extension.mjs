import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension';
import declaration from './extension.json' with { type: 'json' };
import { buildSummary, readOpenQuestionsFile } from './markdown.mjs';
import { createBoardServer } from './server.mjs';
import { saveViewState } from './storage.mjs';

const instances = new Map();

// Workspace-scoped: this file lives at <repo>/.github/extensions/open-questions-board/.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DEFAULT_FILE_PATH = path.join(REPO_ROOT, 'specs', 'Open_Questions.md');

function toCanvasError(error, fallbackCode = 'OPERATION_FAILED') {
	if (error instanceof CanvasError) return error;
	const code = typeof error?.code === 'string' ? error.code : fallbackCode;
	return new CanvasError(code, error?.message ?? 'Unexpected error');
}

function requireInstance(instanceId) {
	const entry = instances.get(instanceId);
	if (!entry) {
		throw new CanvasError('INSTANCE_NOT_FOUND', `No open canvas instance found for "${instanceId}".`);
	}
	return entry;
}

async function validateFilePath(filePath) {
	if (typeof filePath !== 'string' || !filePath.trim()) {
		throw new CanvasError('INVALID_INPUT', 'A non-empty absolute "filePath" is required.');
	}
	const resolved = path.resolve(filePath.trim());
	try {
		const stat = await fs.stat(resolved);
		if (!stat.isFile()) {
			throw new CanvasError('INVALID_INPUT', `Path "${resolved}" is not a file.`);
		}
	} catch (error) {
		if (error instanceof CanvasError) throw error;
		throw new CanvasError('FILE_NOT_FOUND', `Open Questions file not found at "${resolved}".`);
	}
	// Verify the file parses as an Open Questions Markdown table before opening.
	try {
		await readOpenQuestionsFile(resolved);
	} catch (error) {
		throw toCanvasError(error, 'PARSE_ERROR');
	}
	return resolved;
}

const actionHandlers = {
	get_summary: async ({ instanceId, input }) => {
		try {
			const entry = requireInstance(instanceId);
			const parsed = await readOpenQuestionsFile(entry.getFilePath());
			return {
				filePath: entry.getFilePath(),
				...buildSummary(parsed, input ?? {}),
			};
		} catch (error) {
			throw toCanvasError(error, 'READ_FAILED');
		}
	},

	update_question: async ({ instanceId, input }) => {
		try {
			const entry = requireInstance(instanceId);
			if (!input || typeof input.id !== 'string' || !input.id.trim()) {
				throw new CanvasError('INVALID_INPUT', 'Field "id" is required.');
			}
			const { updated, state } = await entry.performUpdate(input);
			return {
				updated,
				statusCounts: state.summary.statusCounts,
			};
		} catch (error) {
			throw toCanvasError(error, 'UPDATE_FAILED');
		}
	},

	accept_default: async ({ instanceId, input }) => {
		try {
			const entry = requireInstance(instanceId);
			if (!input || typeof input.id !== 'string' || !input.id.trim()) {
				throw new CanvasError('INVALID_INPUT', 'Field "id" is required.');
			}
			const { updated, state } = await entry.performAcceptDefault(input);
			return {
				updated,
				statusCounts: state.summary.statusCounts,
			};
		} catch (error) {
			throw toCanvasError(error, 'UPDATE_FAILED');
		}
	},

	add_question: async ({ instanceId, input }) => {
		try {
			const entry = requireInstance(instanceId);
			if (
				!input ||
				typeof input.part !== 'string' ||
				typeof input.id !== 'string' ||
				typeof input.question !== 'string' ||
				typeof input.recommendedDefault !== 'string'
			) {
				throw new CanvasError(
					'INVALID_INPUT',
					'Fields "part", "id", "question", and "recommendedDefault" are required.',
				);
			}
			const { added, state } = await entry.performAdd(input);
			return {
				added,
				statusCounts: state.summary.statusCounts,
			};
		} catch (error) {
			throw toCanvasError(error, 'ADD_FAILED');
		}
	},

	set_filters: async ({ instanceId, input }) => {
		try {
			const entry = requireInstance(instanceId);
			const full = await entry.performSetFilters(input ?? {});
			return {
				view: full.view,
				filteredCount: full.summary.filteredCount,
				totalCount: full.summary.totalCount,
			};
		} catch (error) {
			throw toCanvasError(error, 'FILTER_FAILED');
		}
	},

	reload_file: async ({ instanceId }) => {
		try {
			const entry = requireInstance(instanceId);
			const full = await entry.loadFullState();
			entry.broadcastState(full);
			return {
				filePath: full.filePath,
				statusCounts: full.summary.statusCounts,
				totalCount: full.summary.totalCount,
			};
		} catch (error) {
			throw toCanvasError(error, 'RELOAD_FAILED');
		}
	},
};

let session;

session = await joinSession({
	canvases: declaration.canvases.map(canvas =>
		createCanvas({
			...canvas,
			...(canvas.actions
				? {
						actions: canvas.actions.map(action => ({
							...action,
							handler: actionHandlers[action.name],
						})),
					}
				: {}),
			open: async ({ instanceId, input }) => {
				try {
					const existing = instances.get(instanceId);
					const requestedPath =
						typeof input?.filePath === 'string' && input.filePath.trim()
							? input.filePath
							: existing?.getFilePath() ?? DEFAULT_FILE_PATH;
					const resolvedPath = await validateFilePath(requestedPath);
					if (input?.statusFilter) {
						await saveViewState(resolvedPath, { status: input.statusFilter });
					}

					if (existing) {
						existing.setFilePath(resolvedPath);
						const full = await existing.loadFullState();
						existing.broadcastState(full);
						return { url: existing.url };
					}

					const boardServer = await createBoardServer({
						filePath: resolvedPath,
						onLog: message => {
							session?.log?.(`[open-questions-board] ${message}`);
						},
					});
					instances.set(instanceId, boardServer);
					return { url: boardServer.url };
				} catch (error) {
					throw toCanvasError(error, 'OPEN_FAILED');
				}
			},
			onClose: async ({ instanceId }) => {
				const existing = instances.get(instanceId);
				if (!existing) return;
				instances.delete(instanceId);
				await existing.close();
			},
		}),
	),
});
