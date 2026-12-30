#!/usr/bin/env node
// Validates every agent and skill against the harness contract and checks the AGENTS.md roster.
// Usage: node .github/extensions/agent-builder/validate.mjs [--write-roster] [--root <repo>]
import path from 'node:path';
import process from 'node:process';
import { defaultRepoRoot, scanHarness, syncRoster } from './catalog.mjs';
import { layoutPathFor, readCanvasModel } from './flow.mjs';
import { analyzeWorkflow } from './workflow.mjs';

const args = process.argv.slice(2);
const rootIndex = args.indexOf('--root');
const root = rootIndex !== -1 && args[rootIndex + 1] ? path.resolve(args[rootIndex + 1]) : defaultRepoRoot();
const writeRoster = args.includes('--write-roster');

const layoutPath = layoutPathFor(root);
const layoutRel = path.relative(root, layoutPath).split(path.sep).join('/');
let errorCount = 0;
let warningCount = 0;
// The Canvas model (flow-layout.json) holds intended delegations, link kinds, hand-offs, role contracts and workflow steps.
let canvasModel = { positions: {}, delegations: {}, links: {}, handoffs: {}, contracts: {}, steps: {} };
try {
	canvasModel = await readCanvasModel(layoutPath);
} catch (error) {
	errorCount++;
	process.stdout.write(`ERROR   ${layoutRel}: ${error.message}\n`);
}

const { delegations } = canvasModel;
let scan = await scanHarness(root, { canvasModel });
for (const item of [...scan.agents, ...scan.skills]) {
	for (const diagnostic of item.validation.diagnostics) {
		if (diagnostic.severity === 'error') errorCount++;
		else warningCount++;
		const label = diagnostic.severity === 'error' ? 'ERROR  ' : 'warning';
		process.stdout.write(`${label} ${item.relPath}: ${diagnostic.message}${diagnostic.fix ? `\n        fix: ${diagnostic.fix}` : ''}\n`);
	}
}
for (const name of Object.keys(delegations)) {
	if (!scan.agents.some(agent => agent.fields.name === name)) {
		warningCount++;
		process.stdout.write(`warning ${layoutRel}: delegations list "${name}", which is not an agent in .github/agents.\n        fix: Create the agent, or remove its links on the canvas.\n`);
	}
}

const workflow = analyzeWorkflow({
	agents: scan.agents.map(agent => ({ name: agent.fields.name, tools: agent.fields.tools, delegates: agent.fields.agents ?? [], links: agent.fields.links, handoffs: agent.fields.handoffs })),
	steps: canvasModel.steps,
});
for (const diagnostic of workflow.diagnostics) {
	if (diagnostic.severity === 'error') errorCount++;
	else warningCount++;
	const label = diagnostic.severity === 'error' ? 'ERROR  ' : 'warning';
	process.stdout.write(`${label} ${layoutRel} (workflow${diagnostic.node ? ` ${diagnostic.node}` : ''}): ${diagnostic.message}${diagnostic.fix ? `\n        fix: ${diagnostic.fix}` : ''}\n`);
}
if (workflow.order.length > 0) process.stdout.write(`Workflow order: ${workflow.order.map(id => id.replace(/^(agent|step):/, '')).join(' -> ')}\n`);

if (writeRoster) {
	const changed = await syncRoster(root, scan);
	process.stdout.write(changed ? 'Updated the AGENTS.md roster.\n' : 'AGENTS.md roster already up to date.\n');
	scan = await scanHarness(root, { canvasModel });
}
if (!scan.roster.inSync) {
	errorCount++;
	process.stdout.write(
		`ERROR   AGENTS.md: agent/skill roster is ${scan.roster.present ? 'out of date' : 'missing'}. Run: node .github/extensions/agent-builder/validate.mjs --write-roster\n`,
	);
}
const e = scan.estimates;
process.stdout.write(
	`\n${scan.agents.length} agent(s), ${scan.skills.length} skill(s). Tokens (${e.method}): always-loaded base ${e.base.total}, whole harness ${e.harnessTotal}.\n`,
);
process.stdout.write(`${errorCount} error(s), ${warningCount} warning(s).\n`);
process.exitCode = errorCount > 0 ? 1 : 0;
