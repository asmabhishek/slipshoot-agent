import http from 'node:http';
import { buildHarnessMap } from './map.mjs';
import { renderHtml } from './ui.mjs';

function sendJson(res, status, value) {
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(JSON.stringify(value));
}

export async function createHarnessServer({ root, onLog }) {
	const clients = new Set();

	async function getMap() {
		return buildHarnessMap(root);
	}

	function broadcast(map) {
		const frame = `event: map\ndata: ${JSON.stringify(map)}\n\n`;
		for (const client of clients) {
			try {
				client.write(frame);
			} catch {
				clients.delete(client);
			}
		}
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
			if (req.method === 'GET' && url.pathname === '/api/map') {
				sendJson(res, 200, await getMap());
				return;
			}
			if (req.method === 'GET' && url.pathname === '/api/events') {
				res.writeHead(200, {
					'Content-Type': 'text/event-stream; charset=utf-8',
					'Cache-Control': 'no-cache',
					Connection: 'keep-alive',
				});
				res.write(': connected\n\n');
				clients.add(res);
				req.on('close', () => clients.delete(res));
				return;
			}
			if (req.method === 'POST' && url.pathname === '/api/refresh') {
				const map = await getMap();
				broadcast(map);
				sendJson(res, 200, map);
				return;
			}
			sendJson(res, 404, { error: 'Not found' });
		} catch (error) {
			onLog?.(`Harness map HTTP error: ${error.message}`);
			sendJson(res, 500, { error: error.message });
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

	return {
		url: `http://127.0.0.1:${address.port}/`,
		getMap,
		broadcast,
		close: async () => {
			for (const client of clients) client.end();
			clients.clear();
			await new Promise(resolve => server.close(() => resolve()));
		},
	};
}
