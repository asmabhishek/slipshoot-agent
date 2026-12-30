import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension';
import declaration from './extension.json' with { type: 'json' };
import { createBuilder } from './builder.mjs';
import { defaultRepoRoot } from './catalog.mjs';
import { createPrefsStore } from './drafts.mjs';
import { createBuilderServer } from './server.mjs';

const builder = createBuilder({ root: defaultRepoRoot() });
const prefs = createPrefsStore();
const instances = new Map();
let session;

function asCanvasError(error) {
	if (error instanceof CanvasError) return error;
	return new CanvasError(error?.code ?? 'AGENT_BUILDER_FAILED', error?.message ?? 'Agent Builder request failed.');
}

async function broadcastAll() {
	await Promise.all([...instances.values()].map(instance => instance.broadcast()));
}

function action(run) {
	return async ({ input }) => {
		try {
			const result = await run(input ?? {});
			await broadcastAll();
			return result;
		} catch (error) {
			throw asCanvasError(error);
		}
	};
}

function withoutId(input) {
	const { draftId: _draftId, ...rest } = input;
	return rest;
}

const actionHandlers = {
	get_catalog: action(input => builder.getCatalog(input)),
	create_draft: action(input => builder.createDraft(input)),
	update_draft: action(input => builder.updateDraft(input.draftId, withoutId(input))),
	edit_item: action(input => builder.editItem(input)),
	approve_draft: action(input => builder.approveDraft(input.draftId, { previewHash: input.previewHash })),
	discard_draft: action(input => builder.discardDraft(input.draftId)),
	sync_roster: action(() => builder.syncRoster()),
	discover_mcp_tools: action(input => builder.discoverMcpTools(input)),
	get_flow: action(() => builder.getFlow()),
	connect_nodes: action(input => builder.connect(input)),
	disconnect_nodes: action(input => builder.disconnect(input)),
	upsert_step: action(input => builder.upsertStep(input)),
	delete_step: action(input => builder.deleteStep(input)),
};

session = await joinSession({
	canvases: declaration.canvases.map(canvas =>
		createCanvas({
			...canvas,
			actions: canvas.actions.map(entry => ({ ...entry, handler: actionHandlers[entry.name] })),
			open: async ({ instanceId }) => {
				try {
					await builder.getState();
					const existing = instances.get(instanceId);
					if (existing) {
						await existing.broadcast();
						return { url: existing.url };
					}
					const server = await createBuilderServer({ builder, prefs, onLog: message => session?.log?.(`[agent-builder] ${message}`) });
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
