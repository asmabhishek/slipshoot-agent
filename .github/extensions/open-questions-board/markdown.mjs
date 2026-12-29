import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const VALID_STATUSES = ['Open', 'Resolved', 'Defaulted', 'Deferred', 'Superseded'];

export function todayIsoDate() {
	return new Date().toISOString().slice(0, 10);
}

/**
 * Splits a Markdown table line into trimmed cell strings, respecting escaped pipes (\|).
 */
export function splitTableRow(line) {
	const trimmed = line.trim();
	if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
		return null;
	}
	const inner = trimmed.slice(1, -1);
	const cells = [];
	let current = '';
	for (let i = 0; i < inner.length; i += 1) {
		const ch = inner[i];
		if (ch === '\\' && inner[i + 1] === '|') {
			current += '|';
			i += 1;
		} else if (ch === '|') {
			cells.push(current.trim());
			current = '';
		} else {
			current += ch;
		}
	}
	cells.push(current.trim());
	return cells;
}

export function isSeparatorRow(line) {
	const cells = splitTableRow(line);
	if (!cells || cells.length === 0) return false;
	return cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

export function formatTableCell(value) {
	return String(value ?? '')
		.replace(/\r?\n+/g, ' ')
		.replace(/\|/g, '\\|')
		.trim();
}

export function formatTableRow(cells) {
	return `| ${cells.map(formatTableCell).join(' | ')} |`;
}

function stripBold(text) {
	return text.replace(/\*\*/g, '').trim();
}

function parsePriorityMap(lines) {
	const tiers = [];
	const questionToTier = new Map();
	let inPriority = false;
	let headerSeen = false;

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (/^##\s+/.test(line)) {
			if (inPriority) break;
			if (/priority\s+order/i.test(line)) {
				inPriority = true;
			}
			continue;
		}
		if (!inPriority) continue;

		const cells = splitTableRow(line);
		if (!cells || cells.length < 2) continue;
		if (!headerSeen) {
			if (cells[0].toLowerCase() === 'tier') {
				headerSeen = true;
			}
			continue;
		}
		if (isSeparatorRow(line)) continue;

		const tierLabel = stripBold(cells[0]);
		const questionsCell = cells[1];
		const reason = cells[2] ?? '';
		tiers.push({ label: tierLabel, questionsText: questionsCell, why: reason });

		// Match patterns like "OQ-B09, B05, B04" or "OQ-A03, A04, OQ-B18"
		let lastPrefix = '';
		const tokens = questionsCell.match(/(?:OQ-)?[A-Z]\d+/g) ?? [];
		for (const token of tokens) {
			let normalized = token;
			if (token.startsWith('OQ-')) {
				lastPrefix = 'OQ-';
			} else if (lastPrefix) {
				normalized = `${lastPrefix}${token}`;
			} else {
				normalized = `OQ-${token}`;
			}
			if (!questionToTier.has(normalized)) {
				questionToTier.set(normalized, tierLabel);
			}
		}
	}

	return { tiers, questionToTier };
}

function detectPartKey(heading) {
	const match = heading.match(/^##\s+Part\s+([A-Z0-9]+)\b/i);
	if (match) return match[1].toUpperCase();
	return heading.replace(/^##\s+/, '').trim();
}

export function parseOpenQuestionsMarkdown(rawText) {
	const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
	const lines = rawText.split(/\r?\n/);

	const titleLine = lines.find(line => /^#\s+/.test(line)) ?? '# Open Questions';
	const title = titleLine.replace(/^#\s+/, '').trim();

	const { tiers, questionToTier } = parsePriorityMap(lines);

	const parts = [];
	const questions = [];
	let currentHeading = '';
	let currentPart = null;
	let inQuestionTable = false;
	let changelogHeaderLine = -1;
	let changelogLastRowLine = -1;
	let inChangelog = false;

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];

		if (/^##\s+/.test(line)) {
			inQuestionTable = false;
			currentHeading = line.trim();
			inChangelog = /^##\s+Change\s+log\b/i.test(currentHeading);
			if (!inChangelog) {
				currentPart = null;
			}
			continue;
		}

		if (inChangelog) {
			const cells = splitTableRow(line);
			if (cells && cells.length >= 3) {
				if (changelogHeaderLine === -1 && cells[0].toLowerCase() === 'date') {
					changelogHeaderLine = i;
				} else if (changelogHeaderLine !== -1 && !isSeparatorRow(line)) {
					changelogLastRowLine = i;
				}
			}
			continue;
		}

		const cells = splitTableRow(line);
		if (!cells) {
			if (inQuestionTable && line.trim() !== '') {
				inQuestionTable = false;
			}
			continue;
		}

		if (!inQuestionTable) {
			if (
				cells.length >= 7 &&
				cells[0].toLowerCase() === 'id' &&
				cells[1].toLowerCase() === 'question' &&
				cells[5].toLowerCase() === 'status'
			) {
				inQuestionTable = true;
				const key = detectPartKey(currentHeading || 'Questions');
				const label = currentHeading ? currentHeading.replace(/^##\s+/, '').trim() : 'Questions';
				currentPart = {
					key,
					label,
					headerLine: i,
					lastRowLine: i + 1,
				};
				parts.push(currentPart);
			}
			continue;
		}

		if (isSeparatorRow(line)) {
			if (currentPart) currentPart.lastRowLine = i;
			continue;
		}

		if (cells.length >= 7 && currentPart) {
			currentPart.lastRowLine = i;
			const id = cells[0];
			questions.push({
				id,
				partKey: currentPart.key,
				partLabel: currentPart.label,
				question: cells[1],
				recommendedDefault: cells[2],
				blocks: cells[3],
				updateOnResolution: cells[4],
				status: cells[5],
				answer: cells[6],
				tier: questionToTier.get(id) ?? '',
				lineIndex: i,
			});
		}
	}

	return {
		title,
		eol,
		lines,
		parts,
		tiers,
		questions,
		changelog: {
			headerLine: changelogHeaderLine,
			lastRowLine: changelogLastRowLine,
		},
	};
}

export function buildSummary(parsed, filters = {}) {
	const statusCounts = {
		All: parsed.questions.length,
		Open: 0,
		Resolved: 0,
		Defaulted: 0,
		Deferred: 0,
		Superseded: 0,
	};
	const partCounts = {};

	for (const q of parsed.questions) {
		if (Object.prototype.hasOwnProperty.call(statusCounts, q.status)) {
			statusCounts[q.status] += 1;
		}
		partCounts[q.partKey] = (partCounts[q.partKey] ?? 0) + 1;
	}

	const statusFilter = filters.status && filters.status !== 'All' ? filters.status : null;
	const partFilter = filters.part && filters.part !== 'All' ? filters.part.toUpperCase() : null;
	const tierFilter = filters.tier && filters.tier !== 'All' ? filters.tier : null;
	const search = filters.search ? filters.search.trim().toLowerCase() : '';

	const filtered = parsed.questions.filter(q => {
		if (statusFilter && q.status !== statusFilter) return false;
		if (partFilter && q.partKey.toUpperCase() !== partFilter) return false;
		if (tierFilter && q.tier !== tierFilter) return false;
		if (search) {
			const haystack = `${q.id} ${q.question} ${q.recommendedDefault} ${q.blocks} ${q.updateOnResolution} ${q.status} ${q.answer} ${q.tier}`.toLowerCase();
			if (!haystack.includes(search)) return false;
		}
		return true;
	});

	return {
		title: parsed.title,
		totalCount: parsed.questions.length,
		filteredCount: filtered.length,
		statusCounts,
		partCounts,
		parts: parsed.parts.map(p => ({ key: p.key, label: p.label })),
		tiers: parsed.tiers.map(t => ({ label: t.label, why: t.why })),
		questions: filtered.map(({ lineIndex: _lineIndex, ...rest }) => rest),
	};
}

export async function writeFileAtomic(filePath, content) {
	const dir = path.dirname(filePath);
	const base = path.basename(filePath);
	const tempPath = path.join(dir, `.${base}.${process.pid}.${crypto.randomUUID()}.tmp`);
	try {
		await fs.writeFile(tempPath, content, 'utf8');
		await fs.rename(tempPath, filePath);
	} catch (error) {
		try {
			await fs.unlink(tempPath);
		} catch {
			// Best-effort cleanup of temp file
		}
		throw error;
	}
}

export async function readOpenQuestionsFile(filePath) {
	const raw = await fs.readFile(filePath, 'utf8');
	const parsed = parseOpenQuestionsMarkdown(raw);
	if (parsed.parts.length === 0) {
		const err = new Error('No Open Questions Markdown table found in the specified file.');
		err.code = 'PARSE_ERROR';
		throw err;
	}
	return parsed;
}

export function applyQuestionUpdate(parsed, { id, status, answer, decidedBy, date, appendChangelog = true }) {
	const target = parsed.questions.find(q => q.id.toUpperCase() === id.trim().toUpperCase());
	if (!target) {
		const err = new Error(`Question "${id}" was not found.`);
		err.code = 'QUESTION_NOT_FOUND';
		throw err;
	}

	const nextStatus = status ?? target.status;
	if (!VALID_STATUSES.includes(nextStatus)) {
		const err = new Error(`Invalid status "${nextStatus}". Expected one of: ${VALID_STATUSES.join(', ')}.`);
		err.code = 'INVALID_INPUT';
		throw err;
	}

	const decisionDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIsoDate();
	let nextAnswer = answer !== undefined ? String(answer).trim() : target.answer;

	if (decidedBy && decidedBy.trim() && nextAnswer && !nextAnswer.includes(decidedBy.trim())) {
		nextAnswer = `${nextAnswer} (${decidedBy.trim()}, ${decisionDate})`;
	}

	const updatedLines = [...parsed.lines];
	updatedLines[target.lineIndex] = formatTableRow([
		target.id,
		target.question,
		target.recommendedDefault,
		target.blocks,
		target.updateOnResolution,
		nextStatus,
		nextAnswer,
	]);

	if (appendChangelog && parsed.changelog.lastRowLine !== -1) {
		const changeSummary = `${nextStatus} ${target.id}${nextAnswer ? `: ${nextAnswer.slice(0, 140)}` : ''}`;
		const byText = decidedBy && decidedBy.trim() ? decidedBy.trim() : 'Open Questions Board';
		const changelogRow = formatTableRow([decisionDate, changeSummary, byText]);
		updatedLines.splice(parsed.changelog.lastRowLine + 1, 0, changelogRow);
	}

	const nextText = updatedLines.join(parsed.eol);
	return {
		text: nextText,
		updated: {
			...target,
			status: nextStatus,
			answer: nextAnswer,
		},
	};
}

export function applyAddQuestion(parsed, {
	part,
	id,
	question,
	recommendedDefault,
	blocks = '—',
	updateOnResolution = '—',
	status = 'Open',
	answer = '',
	decidedBy,
	date,
	appendChangelog = true,
}) {
	const cleanId = String(id ?? '').trim();
	if (!cleanId) {
		const err = new Error('Question ID is required.');
		err.code = 'INVALID_INPUT';
		throw err;
	}
	if (parsed.questions.some(q => q.id.toUpperCase() === cleanId.toUpperCase())) {
		const err = new Error(`Question "${cleanId}" already exists.`);
		err.code = 'DUPLICATE_ID';
		throw err;
	}
	if (!VALID_STATUSES.includes(status)) {
		const err = new Error(`Invalid status "${status}".`);
		err.code = 'INVALID_INPUT';
		throw err;
	}

	const targetPart = parsed.parts.find(
		p => p.key.toUpperCase() === String(part ?? '').trim().toUpperCase(),
	);
	if (!targetPart) {
		const available = parsed.parts.map(p => p.key).join(', ');
		const err = new Error(`Part "${part}" not found. Available parts: ${available}.`);
		err.code = 'INVALID_INPUT';
		throw err;
	}

	const updatedLines = [...parsed.lines];
	const newRow = formatTableRow([
		cleanId,
		question,
		recommendedDefault,
		blocks || '—',
		updateOnResolution || '—',
		status,
		answer || '',
	]);

	const insertAt = targetPart.lastRowLine + 1;
	updatedLines.splice(insertAt, 0, newRow);

	if (appendChangelog && parsed.changelog.lastRowLine !== -1) {
		const shift = parsed.changelog.lastRowLine >= insertAt ? 1 : 0;
		const decisionDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIsoDate();
		const byText = decidedBy && decidedBy.trim() ? decidedBy.trim() : 'Open Questions Board';
		const changelogRow = formatTableRow([
			decisionDate,
			`Added ${cleanId} in Part ${targetPart.key}.`,
			byText,
		]);
		updatedLines.splice(parsed.changelog.lastRowLine + shift + 1, 0, changelogRow);
	}

	return {
		text: updatedLines.join(parsed.eol),
		added: {
			id: cleanId,
			partKey: targetPart.key,
			partLabel: targetPart.label,
			question: formatTableCell(question),
			recommendedDefault: formatTableCell(recommendedDefault),
			blocks: formatTableCell(blocks || '—'),
			updateOnResolution: formatTableCell(updateOnResolution || '—'),
			status,
			answer: formatTableCell(answer || ''),
		},
	};
}
