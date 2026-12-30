#!/usr/bin/env node
// One-time backfill of the Requirement Intake Harness columns into existing requirement tables
// (specs/Requirement_Intake_Harness.md 4.1, decision on legacy requirements).
// Adds Type, Area, Stack, Depends on and Version; renames an "Area" title column to "Title".
// Values come from "backfill" in .github/requirements-harness.json. Idempotent: tables that already
// have a Type column are left unchanged. Review the result as one diff before committing.
// Usage: node .github/extensions/requirement-flow/backfill.mjs [--root <repo>] [--check]
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { formatTableRow, splitTableRow } from '../open-questions-board/markdown.mjs';
import { defaultRepoRoot, findTables, loadConfig, parseRequirementsMarkdown } from './contract.mjs';

const NEW_COLUMNS = ['Type', 'Area', 'Stack', 'Depends on', 'Version'];

function classify(id, backfill) {
	const prefix = Object.keys(backfill.byPrefix ?? {})
		.filter(candidate => id.startsWith(candidate))
		.sort((a, b) => b.length - a.length)[0];
	return { ...backfill.default, ...(prefix ? backfill.byPrefix[prefix] : {}), ...(backfill.byId?.[id] ?? {}) };
}

/** Returns { text, changedTables, rows } with the new columns appended to every legacy requirement table. */
export function backfillRequirements(text, config) {
	const { requirements, lines, eol } = parseRequirementsMarkdown(text, config);
	const ids = new Set(requirements.map(requirement => requirement.id));
	const tables = findTables(lines, ['requirement', 'statement']).filter(table => !table.columns.includes('type'));
	const out = [...lines];
	let rows = 0;
	let changedTables = 0;
	for (const table of tables) {
		const tableRows = table.rows.filter(row => ids.has(row.cells[0].replace(/\*\*/g, '').trim()));
		if (tableRows.length === 0) continue;
		changedTables += 1;
		const header = splitTableRow(lines[table.headerLine]).map(cell => (cell.trim().toLowerCase() === 'area' ? 'Title' : cell));
		out[table.headerLine] = formatTableRow([...header, ...NEW_COLUMNS]);
		out[table.separatorLine] = `|${[...header, ...NEW_COLUMNS].map(() => '---').join('|')}|`;
		for (const row of tableRows) {
			const id = row.cells[0].replace(/\*\*/g, '').trim();
			const tags = classify(id, config.backfill ?? {});
			const area = (tags.area ?? []).join(', ') || '—';
			out[row.line] = `${lines[row.line].trimEnd()} ${[tags.type ?? 'feature', area, '—', '—', '1'].join(' | ')} |`;
			rows += 1;
		}
	}
	return { text: out.join(eol), changedTables, rows };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const rootIndex = args.indexOf('--root');
	const root = rootIndex !== -1 ? path.resolve(args[rootIndex + 1]) : defaultRepoRoot();
	const config = await loadConfig(root);
	const file = path.join(root, config.requirementsFile);
	const before = await fs.readFile(file, 'utf8');
	const { text, changedTables, rows } = backfillRequirements(before, config);
	if (args.includes('--check')) {
		process.stdout.write(`${rows} row(s) in ${changedTables} table(s) need backfill.\n`);
		process.exitCode = rows > 0 ? 1 : 0;
	} else if (text !== before) {
		await fs.writeFile(file, text, 'utf8');
		process.stdout.write(`Backfilled ${rows} row(s) in ${changedTables} table(s) of ${config.requirementsFile}. Review the diff before committing.\n`);
	} else {
		process.stdout.write('Nothing to backfill.\n');
	}
}
