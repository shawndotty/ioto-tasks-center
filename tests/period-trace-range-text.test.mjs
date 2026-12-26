import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { formatPeriodTraceRange } = await jiti.import(
	'../src/views/period-trace/range-text.ts',
);
const { resolvePeriodTraceBounds } = await jiti.import(
	'../src/tasks-center/period-trace-model.ts',
);

const NOW = new Date(2026, 11, 26, 10, 0, 0).getTime(); // 2026-12-26（周六）10:00 本地
const UNTIL_NOW = '至今';

test('预设区间：当天单日，其余仅开始补「至今」', () => {
	const today = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-today' },
		NOW,
	);
	assert.equal(formatPeriodTraceRange(today, NOW, UNTIL_NOW), '12-26');

	assert.equal(
		formatPeriodTraceRange(
			resolvePeriodTraceBounds({ kind: 'preset', value: 'updated-calendar-week' }, NOW),
			NOW,
			UNTIL_NOW,
		),
		'12-21 – 至今',
	);
	assert.equal(
		formatPeriodTraceRange(
			resolvePeriodTraceBounds({ kind: 'preset', value: 'updated-two-weeks' }, NOW),
			NOW,
			UNTIL_NOW,
		),
		'12-12 – 至今',
	);
	assert.equal(
		formatPeriodTraceRange(
			resolvePeriodTraceBounds({ kind: 'preset', value: 'updated-month' }, NOW),
			NOW,
			UNTIL_NOW,
		),
		'11-26 – 至今',
	);
});

test('自定义区间：仅开始 / 仅结束 / 跨天 / 同日 / 双端皆空', () => {
	const endOfDay = (date) => new Date(date[0], date[1], date[2]).getTime() + 23 * 3600e3;

	assert.equal(
		formatPeriodTraceRange(
			{ field: 'updated', startMs: new Date(2026, 11, 1).getTime() },
			NOW,
			UNTIL_NOW,
		),
		'12-01 – 至今',
	);
	assert.equal(
		formatPeriodTraceRange(
			{ field: 'updated', endMs: endOfDay([2026, 11, 26]) },
			NOW,
			UNTIL_NOW,
		),
		'至今 – 12-26',
	);
	assert.equal(
		formatPeriodTraceRange(
			{
				field: 'updated',
				startMs: new Date(2026, 11, 1).getTime(),
				endMs: endOfDay([2026, 11, 26]),
			},
			NOW,
			UNTIL_NOW,
		),
		'12-01 – 12-26',
	);
	assert.equal(
		formatPeriodTraceRange(
			{
				field: 'updated',
				startMs: new Date(2026, 11, 26).getTime(),
				endMs: endOfDay([2026, 11, 26]),
			},
			NOW,
			UNTIL_NOW,
		),
		'12-26',
	);
	assert.equal(formatPeriodTraceRange({ field: 'updated' }, NOW, UNTIL_NOW), '');
});

test('跨年：起始日期补全年份', () => {
	assert.equal(
		formatPeriodTraceRange(
			{ field: 'updated', startMs: new Date(2025, 11, 30).getTime() },
			NOW,
			UNTIL_NOW,
		),
		'2025-12-30 – 至今',
	);
});

test('源码契约：头部改用 formatPeriodTraceRange，视图 setField 不再写 custom', () => {
	const headerSource = readFileSync(
		new URL('../src/views/period-trace/header.ts', import.meta.url),
		'utf8',
	);
	assert.match(headerSource, /formatPeriodTraceRange\(/);
	assert.doesNotMatch(headerSource, /`\$\{start\} –`/);
	assert.doesNotMatch(headerSource, /rangeText\(snapshot/);
	assert.doesNotMatch(headerSource, /function rangeText\(/);

	const viewSource = readFileSync(
		new URL('../src/views/period-trace/periodTraceView.ts', import.meta.url),
		'utf8',
	);
	const setFieldBody = viewSource.slice(
		viewSource.indexOf('setField(field: TaskTimeField): void'),
		viewSource.indexOf('refresh(): void'),
	);
	assert.ok(setFieldBody.includes('applyPeriodTraceField('));
	assert.ok(!setFieldBody.includes("kind: 'custom'"));
	assert.ok(!setFieldBody.includes('kind: "custom"'));
});
