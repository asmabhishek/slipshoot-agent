import http from 'node:http';
import {
	applyAddQuestion,
	applyQuestionUpdate,
	buildSummary,
	readOpenQuestionsFile,
	writeFileAtomic,
} from './markdown.mjs';
import { getViewState, saveViewState } from './storage.mjs';
import { renderHtml } from './ui.mjs';

const MAX_BODY_BYTES = 128 * 1024;

function sendJson(res, statusCode, payload) {
	const body = JSON.stringify(payload);
	res.writeHead(statusCode, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(body);
}

async function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on('data', chunk => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				const err = new Error('Request payload exceeds maximum allowed size.');
				err.statusCode = 413;
				reject(err);
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			if (chunks.length === 0) {
				resolve({});
				return;
			}
			try {
				const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
				if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
					const err = new Error('Request body must be a JSON object.');
					err.statusCode = 400;
					reject(err);
					return;
				}
				resolve(parsed);
			} catch {
				const err = new Error('Invalid JSON request body.');
				err.statusCode = 400;
				reject(err);
			}
		});
		req.on('error', reject);
	});
}

export async function createBoardServer({ filePath, stateFilePath, onLog }) {
	let activeFilePath = filePath;
	const sseClients = new Set();

	async function loadFullState() {
		const parsed = await readOpenQuestionsFile(activeFilePath);
		const view = await getViewState(activeFilePath, stateFilePath);
		const summary = buildSummary(parsed, view);
		return { filePath: activeFilePath, view, summary };
	}

	function broadcastState(payload) {
		const frame = `event: state\ndata: ${JSON.stringify(payload)}\n\n`;
		for (const client of sseClients) {
			try {
				client.write(frame);
			} catch {
				sseClients.delete(client);
			}
		}
	}

	async function performUpdate(params) {
		const parsed = await readOpenQuestionsFile(activeFilePath);
		const { text, updated } = applyQuestionUpdate(parsed, params);
		await writeFileAtomic(activeFilePath, text);
		const full = await loadFullState();
		broadcastState(full);
		return { updated, state: full };
	}

	async function performAcceptDefault({ id, decidedBy, note, date }) {
		const parsed = await readOpenQuestionsFile(activeFilePath);
		const target = parsed.questions.find(q => q.id.toUpperCase() === String(id ?? '').trim().toUpperCase());
		if (!target) {
			const err = new Error(`Question "${id}" was not found.`);
			err.code = 'QUESTION_NOT_FOUND';
			throw err;
		}
		const baseAnswer = `Accepted recommended default: ${target.recommendedDefault}`;
		const answer = note && note.trim() ? `${baseAnswer} ${note.trim()}` : baseAnswer;
		return performUpdate({
			id: target.id,
			status: 'Defaulted',
			answer,
			decidedBy,
			date,
			appendChangelog: true,
		});
	}

	async function performAdd(params) {
		const parsed = await readOpenQuestionsFile(activeFilePath);
		const { text, added } = applyAddQuestion(parsed, params);
		await writeFileAtomic(activeFilePath, text);
		await saveViewState(activeFilePath, { selectedId: added.id }, stateFilePath);
		const full = await loadFullState();
		broadcastState(full);
		return { added, state: full };
	}

	async function performSetFilters(patch) {
		await saveViewState(activeFilePath, patch, stateFilePath);
		const full = await loadFullState();
		broadcastState(full);
		return full;
	}

	const server = http.createServer(async (req, res) => {
		try {
			const url = new URL(req.url ?? '/', 'http://127.0.0.1');

			if (req.method === 'GET' && url.pathname === '/') {
				res.writeHead(200, {
					'Content-Type': 'text/html; charset=utf-8',
					'Cache-Control': 'no-store',
				});
				res.end(renderHtml());
				return;
			}

			if (req.method === 'GET' && url.pathname === '/api/events') {
				res.writeHead(200, {
					'Content-Type': 'text/event-stream; charset=utf-8',
					'Cache-Control': 'no-cache',
					Connection: 'keep-alive',
				});
				res.write(': connected\n\n');
				sseClients.add(res);
				req.on('close', () => {
					sseClients.delete(res);
				});
				return;
			}

			if (req.method === 'GET' && url.pathname === '/api/state') {
				const full = await loadFullState();
				sendJson(res, 200, full);
				return;
			}

			if (req.method === 'POST' && url.pathname === '/api/filters') {
				const body = await readJsonBody(req);
				const full = await performSetFilters(body);
				sendJson(res, 200, full);
				return;
			}

			if (req.method === 'POST' && url.pathname === '/api/questions/update') {
				const body = await readJsonBody(req);
				if (typeof body.id !== 'string' || !body.id.trim()) {
					sendJson(res, 400, { error: 'Field "id" is required.' });
					return;
				}
				const { state } = await performUpdate(body);
				sendJson(res, 200, state);
				return;
			}

			if (req.method === 'POST' && url.pathname === '/api/questions/default') {
				const body = await readJsonBody(req);
				if (typeof body.id !== 'string' || !body.id.trim()) {
					sendJson(res, 400, { error: 'Field "id" is required.' });
					return;
				}
				const { state } = await performAcceptDefault(body);
				sendJson(res, 200, state);
				return;
			}

			if (req.method === 'POST' && url.pathname === '/api/questions/add') {
				const body = await readJsonBody(req);
				if (
					typeof body.part !== 'string' ||
					typeof body.id !== 'string' ||
					typeof body.question !== 'string' ||
					typeof body.recommendedDefault !== 'string'
				) {
					sendJson(res, 400, {
						error: 'Fields "part", "id", "question", and "recommendedDefault" are required.',
					});
					return;
				}
				const { state } = await performAdd(body);
				sendJson(res, 200, state);
				return;
			}

			if (req.method === 'POST' && url.pathname === '/api/reload') {
				const full = await loadFullState();
				broadcastState(full);
				sendJson(res, 200, full);
				return;
			}

			sendJson(res, 404, { error: 'Not found' });
		} catch (error) {
			if (onLog) {
				onLog(`HTTP error: ${error.message}`);
			}
			const status = error.statusCode ?? (error.code === 'QUESTION_NOT_FOUND' ? 404 : 400);
			sendJson(res, status, { error: error.message });
		}
	});

	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});

	const address = server.address();
	const url = `http://127.0.0.1:${address.port}/`;

	return {
		url,
		getFilePath: () => activeFilePath,
		setFilePath: nextPath => {
			activeFilePath = nextPath;
		},
		loadFullState,
		broadcastState,
		performUpdate,
		performAcceptDefault,
		performAdd,
		performSetFilters,
		close: async () => {
			for (const client of sseClients) {
				try {
					client.end();
				} catch {
					// Ignore already closed clients
				}
			}
			sseClients.clear();
			await new Promise(resolve => server.close(() => resolve()));
		},
	};
}
