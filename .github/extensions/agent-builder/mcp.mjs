// MCP tool discovery: starts the servers in .vscode/mcp.json on request, asks each for `tools/list`,
// and caches the real `server/tool` names per user under ~/.copilot/extension-data/slipshoot-agent-builder/mcp-tools.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stripJsonComments, writeFileAtomic } from './catalog.mjs';
import { CANVAS_ID, repoKey, resolveCopilotHome } from './drafts.mjs';

const FORMAT = 'slipshoot-agent-builder-mcp-tools';
const VERSION = 1;
const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: CANVAS_ID, version: '1.0.0' };
const MAX_PAGES = 20;
const STDERR_LIMIT = 2000;

export function defaultMcpToolsPath() {
	return path.join(resolveCopilotHome(), 'extension-data', CANVAS_ID, 'mcp-tools.json');
}

/** Server entries from .vscode/mcp.json (`servers` map), or {} when the file is missing or unreadable. */
export async function readMcpConfig(root) {
	let text;
	try {
		text = await fs.readFile(path.join(root, '.vscode', 'mcp.json'), 'utf8');
	} catch {
		return {};
	}
	try {
		const data = JSON.parse(stripJsonComments(text));
		return data && typeof data.servers === 'object' && data.servers && !Array.isArray(data.servers) ? data.servers : {};
	} catch {
		return {};
	}
}

/** Resolves ${workspaceFolder} and ${env:NAME}; returns null when a value needs a VS Code prompt (${input:…}) or another variable. */
function resolveVars(value, root) {
	if (typeof value !== 'string') return value;
	let unresolved = false;
	const out = value.replace(/\$\{([^}]+)\}/g, (match, name) => {
		if (name === 'workspaceFolder') return root;
		if (name.startsWith('env:')) return process.env[name.slice(4)] ?? '';
		unresolved = true;
		return match;
	});
	return unresolved ? null : out;
}

function resolveAll(config, root) {
	const one = value => resolveVars(value, root);
	const map = obj => {
		const out = {};
		for (const [key, value] of Object.entries(obj ?? {})) {
			const resolved = one(String(value));
			if (resolved === null) return null;
			out[key] = resolved;
		}
		return out;
	};
	const args = (config.args ?? []).map(arg => one(String(arg)));
	const resolved = {
		type: config.type ?? (config.url ? 'http' : 'stdio'),
		command: config.command === undefined ? undefined : one(String(config.command)),
		args: args.includes(null) ? null : args,
		cwd: config.cwd === undefined ? undefined : one(String(config.cwd)),
		env: map(config.env),
		url: config.url === undefined ? undefined : one(String(config.url)),
		headers: map(config.headers),
	};
	const needsInput = [resolved.command, resolved.args, resolved.cwd, resolved.env, resolved.url, resolved.headers].some(value => value === null);
	return needsInput ? null : resolved;
}

function rpcError(message) {
	return Object.assign(new Error(message), { code: 'MCP_DISCOVERY_FAILED' });
}

/** Lists tool names through a JSON-RPC `request(method, params)` function, following `nextCursor` pages. */
async function listToolNames(request) {
	const names = [];
	let cursor;
	for (let page = 0; page < MAX_PAGES; page++) {
		const result = await request('tools/list', cursor ? { cursor } : {});
		for (const tool of result?.tools ?? []) if (typeof tool?.name === 'string' && tool.name) names.push(tool.name);
		cursor = result?.nextCursor;
		if (!cursor) break;
	}
	return [...new Set(names)].sort();
}

const quoteWin = arg => (/^[\w\-./:=@\\]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`);

function discoverStdio(config, root, timeoutMs) {
	return new Promise((resolve, reject) => {
		// Windows launchers such as npx are .cmd files, which need a shell.
		const useShell = process.platform === 'win32' && !path.extname(config.command);
		const child = spawn(useShell ? [config.command, ...config.args].map(quoteWin).join(' ') : config.command, useShell ? [] : config.args, {
			cwd: config.cwd || root,
			env: { ...process.env, ...config.env },
			shell: useShell,
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true,
		});
		const pending = new Map();
		let nextId = 1;
		let buffer = '';
		let stderr = '';
		let settled = false;
		const finish = (error, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			for (const { reject: fail } of pending.values()) fail(rpcError('Server closed.'));
			pending.clear();
			try {
				child.stdin.end();
			} catch {}
			if (child.exitCode === null) {
				if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
				else child.kill();
			}
			if (error) reject(error);
			else resolve(value);
		};
		const timer = setTimeout(() => finish(rpcError(`No answer within ${Math.round(timeoutMs / 1000)} s.${stderr ? ` stderr: ${stderr.trim().slice(-300)}` : ''}`)), timeoutMs);
		const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
		const request = (method, params) => new Promise((ok, fail) => {
			const id = nextId++;
			pending.set(id, { resolve: ok, reject: fail });
			send({ jsonrpc: '2.0', id, method, params });
		});
		child.on('error', error => finish(rpcError(`Could not start "${config.command}": ${error.message}`)));
		child.on('exit', code => finish(rpcError(`Server exited (code ${code}) before listing tools.${stderr ? ` stderr: ${stderr.trim().slice(-300)}` : ''}`)));
		child.stdin.on('error', () => {});
		child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-STDERR_LIMIT); });
		child.stdout.on('data', chunk => {
			buffer += chunk;
			let newline;
			while ((newline = buffer.indexOf('\n')) !== -1) {
				const line = buffer.slice(0, newline).trim();
				buffer = buffer.slice(newline + 1);
				if (!line) continue;
				let message;
				try {
					message = JSON.parse(line);
				} catch {
					continue;
				}
				const waiter = message?.id !== undefined ? pending.get(message.id) : null;
				if (!waiter) continue;
				pending.delete(message.id);
				if (message.error) waiter.reject(rpcError(message.error.message ?? 'Server returned an error.'));
				else waiter.resolve(message.result);
			}
		});
		(async () => {
			await request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO });
			send({ jsonrpc: '2.0', method: 'notifications/initialized' });
			return listToolNames(request);
		})().then(names => finish(null, names), error => finish(error));
	});
}

/** Reads a JSON-RPC response from a Streamable HTTP reply, which is either JSON or an SSE stream. */
async function readHttpResult(res, id) {
	const text = await res.text();
	const type = res.headers.get('content-type') ?? '';
	const messages = [];
	if (type.includes('text/event-stream')) {
		for (const event of text.split(/\r?\n\r?\n/)) {
			const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
			if (data) try { messages.push(JSON.parse(data)); } catch {}
		}
	} else if (text) {
		const parsed = JSON.parse(text);
		messages.push(...(Array.isArray(parsed) ? parsed : [parsed]));
	}
	const message = messages.find(entry => entry?.id === id);
	if (!message) throw rpcError('The server reply had no JSON-RPC response.');
	if (message.error) throw rpcError(message.error.message ?? 'Server returned an error.');
	return message.result;
}

async function discoverHttp(config, timeoutMs) {
	const signal = AbortSignal.timeout(timeoutMs);
	let sessionId = null;
	let nextId = 1;
	const post = async (body, expectReply) => {
		const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL_VERSION, ...config.headers };
		if (sessionId) headers['Mcp-Session-Id'] = sessionId;
		const res = await fetch(config.url, { method: 'POST', headers, body: JSON.stringify(body), signal });
		if (res.status === 401 || res.status === 403) throw rpcError(`HTTP ${res.status}: the server needs sign-in. VS Code handles that; type the tool names under "More MCP tools".`);
		if (!res.ok && !(res.status === 202 && !expectReply)) throw rpcError(`HTTP ${res.status} ${res.statusText}`);
		sessionId = res.headers.get('mcp-session-id') ?? sessionId;
		return expectReply ? readHttpResult(res, body.id) : (await res.text(), null);
	};
	const request = (method, params) => post({ jsonrpc: '2.0', id: nextId++, method, params }, true);
	try {
		await request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO });
		await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);
		return await listToolNames(request);
	} catch (error) {
		if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw rpcError(`No answer within ${Math.round(timeoutMs / 1000)} s.`);
		throw error.code === 'MCP_DISCOVERY_FAILED' ? error : rpcError(error.message);
	}
}

/** Discovers one server's tools. Never throws; returns { status: 'ok' | 'error' | 'skipped', tools, message }. */
export async function discoverServer(name, rawConfig, root, { timeoutMs = 20000 } = {}) {
	const discoveredAt = new Date().toISOString();
	const config = rawConfig && typeof rawConfig === 'object' ? resolveAll(rawConfig, root) : null;
	if (!config) return { status: 'skipped', tools: [], message: 'Uses a ${input:…} value that VS Code prompts for; type its tool names under "More MCP tools".', discoveredAt };
	try {
		let tools;
		if (config.type === 'stdio') {
			if (!config.command) return { status: 'error', tools: [], message: 'stdio server has no "command".', discoveredAt };
			tools = await discoverStdio({ ...config, args: config.args ?? [], env: config.env ?? {} }, root, timeoutMs);
		} else if (config.type === 'http') {
			if (!config.url) return { status: 'error', tools: [], message: 'http server has no "url".', discoveredAt };
			tools = await discoverHttp({ ...config, headers: config.headers ?? {} }, timeoutMs);
		} else {
			return { status: 'skipped', tools: [], message: `Transport "${config.type}" is not supported for discovery; type its tool names under "More MCP tools".`, discoveredAt };
		}
		return { status: 'ok', tools, message: `${tools.length} tool(s)`, discoveredAt };
	} catch (error) {
		return { status: 'error', tools: [], message: error.message, discoveredAt };
	}
}

/** Discovers all (or the named) configured servers in parallel. */
export async function discoverMcpTools(root, { servers, timeoutMs } = {}) {
	const config = await readMcpConfig(root);
	const names = Object.keys(config).filter(name => !servers?.length || servers.includes(name)).sort();
	const unknown = (servers ?? []).filter(name => !Object.hasOwn(config, name));
	if (unknown.length) throw Object.assign(new Error(`Not in .vscode/mcp.json: ${unknown.join(', ')}.`), { code: 'INVALID_INPUT' });
	const results = await Promise.all(names.map(name => discoverServer(name, config[name], root, { timeoutMs })));
	return Object.fromEntries(names.map((name, index) => [name, results[index]]));
}

function isResult(entry) {
	return entry && ['ok', 'error', 'skipped'].includes(entry.status) && Array.isArray(entry.tools) && entry.tools.every(tool => typeof tool === 'string');
}

/** Per-user cache of discovery results, keyed by repository (servers can depend on user settings and secrets). */
export function createMcpToolsStore(root, filePath = defaultMcpToolsPath()) {
	const key = repoKey(root);
	async function readAll() {
		try {
			const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
			return data?.format === FORMAT && data.version === VERSION && data.repos && typeof data.repos === 'object' ? data : null;
		} catch {
			return null;
		}
	}
	return {
		filePath,
		async read() {
			const servers = (await readAll())?.repos?.[key]?.servers ?? {};
			return Object.fromEntries(Object.entries(servers).filter(([, entry]) => isResult(entry)));
		},
		async merge(results) {
			const data = (await readAll()) ?? { format: FORMAT, version: VERSION, repos: {} };
			const repo = data.repos[key] ?? { root: path.resolve(root), servers: {} };
			repo.servers = { ...repo.servers, ...results };
			data.repos[key] = repo;
			await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
			return repo.servers;
		},
	};
}
