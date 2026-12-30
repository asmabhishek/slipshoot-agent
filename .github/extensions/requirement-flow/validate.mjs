#!/usr/bin/env node
// Reports the requirement flow: counts, readiness, links and gaps (specs/Requirement_Intake_Harness.md 4.4).
// Exits 1 only on integrity errors (unknown IDs, cycles, secrets, duplicate IDs, unknown tags, bad versions).
// Readiness gaps (G-AC, G-OQ) and warnings are reported but do not fail the run.
// Usage: node .github/extensions/requirement-flow/validate.mjs [--root <repo>] [--json] [--gaps <code,...>]
import path from 'node:path';
import process from 'node:process';
import { defaultRepoRoot, loadRequirementFlow } from './contract.mjs';

const args = process.argv.slice(2);
const option = name => {
	const index = args.indexOf(name);
	return index !== -1 ? args[index + 1] : undefined;
};
const root = option('--root') ? path.resolve(option('--root')) : defaultRepoRoot();
const flow = await loadRequirementFlow(root);
const { summary } = flow;

if (args.includes('--json')) {
	process.stdout.write(`${JSON.stringify({ files: flow.files, missing: flow.missing, summary }, null, 2)}\n`);
} else {
	const line = (label, values) => `${label.padEnd(10)} ${Object.entries(values).map(([k, v]) => `${k} ${v}`).join(' · ') || '-'}\n`;
	process.stdout.write(`Requirement flow: ${flow.files.requirements}\n`);
	process.stdout.write(line('Nodes', summary.counts));
	process.stdout.write(line('Lanes', summary.lanes));
	process.stdout.write(line('Status', summary.status));
	process.stdout.write(line('Waves', summary.waves));
	process.stdout.write(line('Links', summary.links));
	process.stdout.write(line('Gaps', summary.gaps));
	const wanted = (option('--gaps') ?? '').split(',').filter(Boolean);
	for (const node of flow.nodes) {
		for (const gap of node.gaps) {
			if (gap.integrity || wanted.includes(gap.code)) {
				process.stdout.write(`${gap.severity.toUpperCase().padEnd(8)}${gap.code.padEnd(10)}${node.id}${node.line ? ` (line ${node.line})` : ''}: ${gap.message}\n`);
			}
		}
	}
}

for (const file of flow.missing) process.stdout.write(`ERROR   missing file ${file}\n`);
const failures = summary.integrityErrors.length + flow.missing.length;
process.stdout.write(`${failures} integrity error(s), ${summary.readinessErrors} readiness gap(s), ${summary.warnings} warning(s)\n`);
process.exitCode = failures > 0 ? 1 : 0;
