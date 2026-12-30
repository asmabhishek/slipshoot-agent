// Workflow analysis over agents, link kinds, hand-offs and steps (start, human gate, pipeline).
// Pure functions: used by the builder state, the canvas Trace view and validate.mjs in CI.
import { BACK_LINK_KINDS } from './contract.mjs';

const canEdit = tools => tools === null || tools === undefined || tools.some(tool => ['edit', '*'].includes(String(tool).toLowerCase()));

/**
 * @param {{ agents: Array<{ name: string, tools: string[]|null, delegates: string[], links?: Record<string, {kind: string, maxLoops?: number}>, handoffs?: string[] }>,
 *   steps: Record<string, { type: 'start'|'gate'|'pipeline', label?: string, approver?: string, workflow?: string, next?: string[] }> }} input
 * @returns {{ edges: Array<{from: string, to: string, kind: string, back: boolean}>, order: string[], ranks: Record<string, number>, diagnostics: Array<{severity: string, node: string, message: string, fix: string}>, hasWorkflow: boolean }}
 */
export function analyzeWorkflow({ agents, steps = {} }) {
	const diagnostics = [];
	const add = (severity, node, message, fix = '') => diagnostics.push({ severity, node, message, fix });
	const agentByName = new Map(agents.map(agent => [agent.name, agent]));
	const nodeExists = id => (id.startsWith('agent:') ? agentByName.has(id.slice(6)) : id.startsWith('step:') ? Object.hasOwn(steps, id.slice(5)) : false);
	const label = id => (id.startsWith('step:') ? steps[id.slice(5)]?.label || id.slice(5) : id.slice(6));

	const edges = [];
	for (const agent of agents) {
		for (const name of agent.delegates ?? []) {
			const kind = agent.links?.[name]?.kind ?? 'next';
			edges.push({ from: `agent:${agent.name}`, to: `agent:${name}`, kind, back: BACK_LINK_KINDS.includes(kind) });
		}
		for (const step of agent.handoffs ?? []) {
			if (!Object.hasOwn(steps, step)) add('error', `agent:${agent.name}`, `${agent.name} hands off to unknown step "${step}".`, 'Create the step, or remove the hand-off.');
			else edges.push({ from: `agent:${agent.name}`, to: `step:${step}`, kind: 'next', back: false });
		}
	}
	for (const [name, step] of Object.entries(steps)) {
		for (const ref of step.next ?? []) {
			if (!nodeExists(ref)) add('error', `step:${name}`, `Step "${step.label || name}" points to missing ${ref.replace(':', ' ')}.`, 'Reconnect the step, or create the missing item.');
			else edges.push({ from: `step:${name}`, to: ref, kind: 'next', back: false });
		}
		if ((step.next ?? []).length === 0 && step.type !== 'pipeline') {
			add('warning', `step:${name}`, `${step.type === 'gate' ? 'Gate' : 'Start'} "${step.label || name}" leads nowhere.`, 'Connect it to the agent or step that runs next.');
		}
		if (step.type === 'gate' && !step.approver) add('warning', `step:${name}`, `Gate "${step.label || name}" names no approver.`, 'Say who approves, for example "Tech lead".');
		if (step.type === 'pipeline' && !step.workflow) add('warning', `step:${name}`, `Pipeline "${step.label || name}" names no workflow file.`, 'Set the workflow path, for example .github/workflows/app-cd.yml.');
	}
	const hasWorkflow = Object.keys(steps).length > 0 || edges.some(edge => edge.kind !== 'next');
	const forward = edges.filter(edge => !edge.back);
	const out = new Map();
	for (const edge of forward) (out.get(edge.from) ?? out.set(edge.from, []).get(edge.from)).push(edge.to);

	const starts = Object.entries(steps).filter(([, step]) => step.type === 'start').map(([name]) => `step:${name}`);
	if (hasWorkflow && starts.length === 0) add('warning', '', 'The workflow has no start step, so its order and gates cannot be checked.', 'Add a Start step and connect it to the first agent (for example the router).');
	if (starts.length > 1) add('warning', '', `The workflow has ${starts.length} start steps.`, 'Keep one start step per workflow.');

	// Forward cycles make the order ambiguous; loops must be explicit on-fail or feedback links.
	const color = new Map();
	const cycles = [];
	const visit = (id, trail) => {
		color.set(id, 1);
		for (const to of out.get(id) ?? []) {
			if (color.get(to) === 1) cycles.push([...trail.slice(trail.indexOf(to)), to]);
			else if (!color.get(to)) visit(to, [...trail, to]);
		}
		color.set(id, 2);
	};
	for (const id of [...starts, ...out.keys()]) if (!color.get(id)) visit(id, [id]);
	for (const cycle of cycles.slice(0, 5)) {
		add('warning', cycle[0], `Loop without an exit kind: ${cycle.map(label).join(' → ')}.`, 'Mark the link that goes back as "on-fail" (with max loops) or "feedback".');
	}

	// Longest-path ranks from the start over forward links (cycles are cut where they were found).
	const ranks = {};
	const order = [];
	if (starts.length > 0) {
		const inCycle = new Set(cycles.map(cycle => `${cycle.at(-2)}>${cycle.at(-1)}`));
		const queue = starts.map(id => [id, 0]);
		for (const id of starts) ranks[id] = 0;
		let guard = 0;
		while (queue.length && guard++ < 10000) {
			const [id, rank] = queue.shift();
			for (const to of out.get(id) ?? []) {
				if (inCycle.has(`${id}>${to}`)) continue;
				if (ranks[to] === undefined || ranks[to] < rank + 1) {
					ranks[to] = rank + 1;
					queue.push([to, rank + 1]);
				}
			}
		}
		order.push(...Object.keys(ranks).sort((a, b) => ranks[a] - ranks[b] || label(a).localeCompare(label(b))));

		// Everything reachable without passing a human gate.
		const open = new Set(starts);
		const stack = [...starts];
		while (stack.length) {
			const id = stack.pop();
			if (id.startsWith('step:') && steps[id.slice(5)]?.type === 'gate') continue;
			for (const to of out.get(id) ?? []) if (!open.has(to)) open.add(to), stack.push(to);
		}
		for (const id of open) {
			if (id.startsWith('agent:') && canEdit(agentByName.get(id.slice(6))?.tools)) {
				add('warning', id, `${label(id)} can edit files and is reachable from the start without passing a human gate.`, 'Route the path through a human approval gate, or make the agent read-only.');
			}
			if (id.startsWith('step:') && steps[id.slice(5)]?.type === 'pipeline') {
				add('error', id, `Pipeline "${label(id)}" is reachable without passing a human gate.`, 'Put a human approval gate before the pipeline.');
			}
		}

		const reachable = new Set(Object.keys(ranks));
		for (const edge of edges) if (reachable.has(edge.from)) reachable.add(edge.to);
		const wired = new Set(edges.flatMap(edge => [edge.from, edge.to]));
		for (const id of [...Object.keys(steps).map(name => `step:${name}`), ...[...wired].filter(id => id.startsWith('agent:'))]) {
			if (!reachable.has(id)) add('warning', id, `${label(id)} is not reachable from the start step.`, 'Connect it from an earlier agent or step, or remove it from the workflow.');
		}
	}
	return { edges, order, ranks, diagnostics, hasWorkflow };
}
