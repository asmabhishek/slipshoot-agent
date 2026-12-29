import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension';
import declaration from './extension.json' with { type: 'json' };
import { createHarnessServer } from './server.mjs';

const extensionDir = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(extensionDir, '..', '..', '..');
const instances = new Map();
let session;

function requireInstance(instanceId) {
	const instance = instances.get(instanceId);
	if (!instance) {
		throw new CanvasError('INSTANCE_NOT_FOUND', `No Harness Map instance found for "${instanceId}".`);
	}
	return instance;
}

function asCanvasError(error) {
	if (error instanceof CanvasError) return error;
	return new CanvasError(error?.code ?? 'HARNESS_MAP_FAILED', error?.message ?? 'Could not load harness map.');
}

const actionHandlers = {
	get_map: async ({ instanceId }) => {
		try {
			const instance = requireInstance(instanceId);
			const map = await instance.getMap();
			instance.broadcast(map);
			return map;
		} catch (error) {
			throw asCanvasError(error);
		}
	},
	refresh_map: async ({ instanceId }) => {
		try {
			const instance = requireInstance(instanceId);
			const map = await instance.getMap();
			instance.broadcast(map);
			return map;
		} catch (error) {
			throw asCanvasError(error);
		}
	},
};

session = await joinSession({
	canvases: declaration.canvases.map(canvas =>
		createCanvas({
			...canvas,
			actions: canvas.actions.map(action => ({
				...action,
				handler: actionHandlers[action.name],
			})),
			open: async ({ instanceId }) => {
				try {
					const existing = instances.get(instanceId);
					if (existing) {
						const map = await existing.getMap();
						existing.broadcast(map);
						return { url: existing.url };
					}
					const server = await createHarnessServer({
						root: workspaceRoot,
						onLog: message => session?.log?.(`[harness-map] ${message}`),
					});
					instances.set(instanceId, server);
					return { url: server.url };
				} catch (error) {
					throw asCanvasError(error);
				}
			},
			onClose: async ({ instanceId }) => {
				const instance = instances.get(instanceId);
				if (!instance) return;
				instances.delete(instanceId);
				await instance.close();
			},
		}),
	),
});
