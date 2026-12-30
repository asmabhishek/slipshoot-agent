import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPILOT_HARNESS, LINK_KINDS, SDLC_STAGES, STEP_TYPES, TOOL_ALIASES } from './contract.mjs';
import { createPrefsStore } from './drafts.mjs';
import { renderHtml } from './ui.mjs';

const MAX_BODY_BYTES = 256 * 1024;
const extensionDir = path.dirname(fileURLToPath(import.meta.url));

/** Fingerprint of the extension's code; the running process keeps the version it loaded until the extension is reloaded. */
async function codeFingerprint() {
	const names = (await fs.readdir(extensionDir)).filter(name => (name.endsWith('.mjs') && !name.endsWith('.test.mjs')) || name === 'extension.json' || name === 'models.json').sort();
	const stats = await Promise.all(names.map(async name => {
		const stat = await fs.stat(path.join(extensionDir, name)).catch(() => null);
		return `${name}:${stat?.size ?? 0}:${stat?.mtimeMs ?? 0}`;
	}));
	return stats.join('|');
}
const loadedFingerprint = await codeFingerprint();

function sendJson(res, status, value) {
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(value));
}

function statusFor(code) {
	switch (code) {
		case 'INVALID_INPUT':
		case 'VALIDATION_FAILED':
		case 'UNSUPPORTED_FRONTMATTER':
		case 'RENAME_UNSUPPORTED':
			return 400;
		case 'DRAFT_NOT_FOUND':
		case 'ITEM_NOT_FOUND':
			return 404;
		case 'ALREADY_EXISTS':
		case 'CONFLICT':
		case 'STALE_PREVIEW':
		case 'CORRUPT_LAYOUT':
			return 409;
		default:
			return 500;
	}
}

async function readJson(req) {
	if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
		throw Object.assign(new Error('Content-Type must be application/json.'), { code: 'INVALID_INPUT' });
	}
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request body too large.'), { code: 'INVALID_INPUT' });
		chunks.push(chunk);
	}
	try {
		const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
		if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
		return value;
	} catch {
		throw Object.assign(new Error('Body must be a JSON object.'), { code: 'INVALID_INPUT' });
	}
}

/** Serves the Agent Builder UI and a small same-origin JSON API backed by the builder service. */
export async function createBuilderServer({ builder, prefs = createPrefsStore(), onLog }) {
	const clients = new Set();
	// Mutations need this token, which only the served page knows, so other local web pages cannot drive the API.
	const token = crypto.randomBytes(24).toString('hex');
	const staticData = {
		sdlcStages: SDLC_STAGES,
		toolAliases: TOOL_ALIASES,
		linkKinds: LINK_KINDS,
		stepTypes: STEP_TYPES,
		harness: { label: COPILOT_HARNESS.label, agentKeys: COPILOT_HARNESS.agentKeys, skillKeys: COPILOT_HARNESS.skillKeys },
	};

	async function currentState() {
		const state = await builder.getState();
		return { ...state, runtime: { codeStale: (await codeFingerprint()) !== loadedFingerprint } };
	}

	async function broadcast() {
		let frame;
		try {
			frame = `event: state\ndata: ${JSON.stringify(await currentState())}\n\n`;
		} catch (error) {
			frame = `event: failure\ndata: ${JSON.stringify({ error: error.message })}\n\n`;
		}
		for (const client of clients) {
			try {
				client.write(frame);
			} catch {
				clients.delete(client);
			}
		}
	}

	const routes = [
		['POST', /^\/api\/drafts$/, (_m, body) => builder.createDraft(body)],
		['PUT', /^\/api\/drafts\/([\w-]+)$/, (m, body) => builder.updateDraft(m[1], body)],
		['POST', /^\/api\/drafts\/([\w-]+)\/approve$/, (m, body) => builder.approveDraft(m[1], body)],
		['DELETE', /^\/api\/drafts\/([\w-]+)$/, m => builder.discardDraft(m[1])],
		['POST', /^\/api\/items\/edit$/, (_m, body) => builder.editItem(body)],
		['POST', /^\/api\/roster\/sync$/, () => builder.syncRoster()],
		['POST', /^\/api\/mcp\/discover$/, (_m, body) => builder.discoverMcpTools(body)],
		['POST', /^\/api\/flow\/connect$/, (_m, body) => builder.connect(body)],
		['POST', /^\/api\/flow\/disconnect$/, (_m, body) => builder.disconnect(body)],
		['PUT', /^\/api\/flow\/position$/, (_m, body) => builder.setPosition(body)],
		['PUT', /^\/api\/flow\/positions$/, (_m, body) => builder.setPositions(body)],
		['PUT', /^\/api\/flow\/steps$/, (_m, body) => builder.upsertStep(body)],
		['DELETE', /^\/api\/flow\/steps\/([a-z0-9-]+)$/, m => builder.deleteStep({ name: m[1] })],
		['PUT', /^\/api\/prefs$/, (_m, body) => prefs.write(body), { quiet: true }],
	];

	const server = http.createServer(async (req, res) => {
		try {
			const url = new URL(req.url ?? '/', 'http://127.0.0.1');
			if (req.method === 'GET' && url.pathname === '/') {
				res.writeHead(200, {
					'Content-Type': 'text/html; charset=utf-8',
					'Cache-Control': 'no-store',
					'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
				});
				res.end(renderHtml({ token, ...staticData, prefs: await prefs.read() }));
				return;
			}
			if (req.method === 'GET' && url.pathname === '/api/health') {
				sendJson(res, 200, { ok: true, codeStale: (await codeFingerprint()) !== loadedFingerprint });
				return;
			}
			if (req.method === 'GET' && url.pathname === '/api/state') {
				sendJson(res, 200, await currentState());
				return;
			}
			if (req.method === 'GET' && url.pathname === '/api/events') {
				res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
				res.write(': connected\n\n');
				clients.add(res);
				req.on('close', () => clients.delete(res));
				return;
			}
			for (const [method, pattern, handler, options] of routes) {
				const match = pattern.exec(url.pathname);
				if (req.method !== method || !match) continue;
				if (req.headers['x-builder-token'] !== token) {
					sendJson(res, 403, { error: 'Missing or invalid builder token.' });
					return;
				}
				const body = method === 'POST' || method === 'PUT' ? await readJson(req) : {};
				const result = await handler(match, body);
				sendJson(res, 200, result);
				if (!options?.quiet) void broadcast();
				return;
			}
			sendJson(res, 404, { error: 'Not found' });
		} catch (error) {
			const status = statusFor(error?.code);
			if (status === 500) onLog?.(`HTTP error: ${error?.message}`);
			sendJson(res, status, { error: error?.message ?? 'Request failed.', code: error?.code ?? 'FAILED' });
		}
	});

	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});

	return {
		url: `http://127.0.0.1:${server.address().port}/`,
		broadcast,
		close: async () => {
			for (const client of clients) client.end();
			clients.clear();
			await new Promise(resolve => server.close(() => resolve()));
		},
	};
}
