// Vertical lane layout for the Requirement Flow canvas (specs/Requirement_Intake_Harness.md 4.7).
// Requirements sit in lanes (by type or by delivery wave), top to bottom, ordered by wave and file order.
// Questions, stories and stack nodes sit in columns to the right, ordered next to what they link to.
// The flow ends with the Requirements approval gate and the hand-off to orchestrate.

export const NODE_W = 196;
export const NODE_H = 60;
const GAP_X = 18;
const GAP_Y = 18;
const LANE_HEAD = 40;
const LANE_PAD = 16;
const MAIN_COLUMNS = 6;
const SIDE_COLUMNS = 2;
const SIDE_GAP = 120;

export const GATE_ID = 'gate:requirements-approval';
export const HANDOFF_ID = 'handoff:orchestrate';

const LANE_LABELS = {
	foundational: 'Foundational',
	feature: 'Feature',
	validation: 'Validation',
	'non-functional': 'Non-functional',
	change: 'Change',
	unclassified: 'Unclassified (no Type)',
};

function laneKey(node, groupBy) {
	if (groupBy === 'wave') return node.wave ? `wave ${node.wave}` : 'no wave (cycle)';
	return node.lane;
}

/**
 * @param {{nodes: object[], links: object[], summary: object}} flow
 * @param {{groupBy?: 'type'|'wave', showQuestions?: boolean, showStories?: boolean}} options
 */
export function layoutFlow(flow, { groupBy = 'type', showQuestions = true, showStories = true } = {}) {
	const positions = {};
	const lanes = [];
	const requirements = flow.nodes.filter(node => node.kind === 'requirement');
	const order = groupBy === 'wave'
		? [...new Set(requirements.map(node => laneKey(node, groupBy)))].sort((a, b) => (parseInt(a.slice(5), 10) || 1e9) - (parseInt(b.slice(5), 10) || 1e9))
		: flow.summary.laneOrder;

	const colX = column => LANE_PAD + column * (NODE_W + GAP_X);
	const mainWidth = LANE_PAD * 2 + MAIN_COLUMNS * NODE_W + (MAIN_COLUMNS - 1) * GAP_X;
	let y = 0;
	for (const key of order) {
		const members = requirements
			.filter(node => laneKey(node, groupBy) === key)
			.sort((a, b) => (a.wave ?? 1e9) - (b.wave ?? 1e9) || a.line - b.line);
		if (members.length === 0) continue;
		const rows = Math.ceil(members.length / MAIN_COLUMNS);
		const height = LANE_HEAD + rows * NODE_H + (rows - 1) * GAP_Y + LANE_PAD;
		lanes.push({ key, label: LANE_LABELS[key] ?? key, x: 0, y, width: mainWidth, height, count: members.length });
		members.forEach((node, index) => {
			positions[node.id] = {
				x: colX(index % MAIN_COLUMNS),
				y: y + LANE_HEAD + Math.floor(index / MAIN_COLUMNS) * (NODE_H + GAP_Y),
			};
		});
		y += height + GAP_Y * 2;
	}

	const synthetic = [
		{ id: GATE_ID, kind: 'gate', title: 'Requirements approval', lane: 'approval', gaps: [] },
		{ id: HANDOFF_ID, kind: 'handoff', title: 'orchestrate', lane: 'approval', gaps: [] },
	];
	positions[GATE_ID] = { x: (mainWidth - NODE_W) / 2, y: y + GAP_Y };
	positions[HANDOFF_ID] = { x: (mainWidth - NODE_W) / 2, y: y + GAP_Y * 2 + NODE_H * 2 };
	const syntheticLinks = [
		{ from: GATE_ID, to: HANDOFF_ID, kind: 'approval', via: 'flow' },
		...requirements
			.filter(node => node.status === 'ready' || node.status === 'approved')
			.map(node => ({ from: node.id, to: GATE_ID, kind: 'approval', via: 'flow' })),
	];
	const mainHeight = positions[HANDOFF_ID].y + NODE_H;

	// Side columns: each node is placed near the average height of the requirements it links to.
	let sideX = mainWidth + SIDE_GAP;
	const sideKinds = [
		...(showQuestions ? [['question', 'Open questions']] : []),
		...(showStories ? [['story', 'Stories']] : []),
		['stack', 'Stack and skills'],
	];
	const anchorY = id => {
		const ys = flow.links
			.filter(link => link.from === id || link.to === id)
			.map(link => positions[link.from === id ? link.to : link.from])
			.filter(Boolean)
			.map(position => position.y);
		return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Number.MAX_SAFE_INTEGER;
	};
	for (const [kind, label] of sideKinds) {
		const members = flow.nodes.filter(node => node.kind === kind || (kind === 'stack' && node.kind === 'skill'));
		if (members.length === 0) continue;
		const sorted = members.map(node => ({ node, anchor: anchorY(node.id) })).sort((a, b) => a.anchor - b.anchor || String(a.node.id).localeCompare(String(b.node.id)));
		const rows = Math.ceil(sorted.length / SIDE_COLUMNS);
		const width = LANE_PAD * 2 + SIDE_COLUMNS * NODE_W + (SIDE_COLUMNS - 1) * GAP_X;
		const height = LANE_HEAD + rows * NODE_H + (rows - 1) * GAP_Y + LANE_PAD;
		lanes.push({ key: kind, label, x: sideX, y: 0, width, height, count: members.length, side: true });
		sorted.forEach(({ node }, index) => {
			positions[node.id] = {
				x: sideX + LANE_PAD + (index % SIDE_COLUMNS) * (NODE_W + GAP_X),
				y: LANE_HEAD + Math.floor(index / SIDE_COLUMNS) * (NODE_H + GAP_Y),
			};
		});
		sideX += width + GAP_X * 2;
	}

	const visible = new Set(Object.keys(positions));
	const links = [...flow.links, ...syntheticLinks].filter(link => visible.has(link.from) && visible.has(link.to));
	const sideHeight = Math.max(0, ...lanes.filter(lane => lane.side).map(lane => lane.height));
	return {
		positions,
		lanes: lanes.filter(lane => !lane.side).concat(lanes.filter(lane => lane.side)).filter(lane => groupBy === 'wave' || !lane.side || true),
		synthetic,
		links,
		size: { width: sideX, height: Math.max(mainHeight, sideHeight) },
		nodeSize: { width: NODE_W, height: NODE_H },
	};
}
