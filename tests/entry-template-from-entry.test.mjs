import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 「基于此条目创建条目模板」纯逻辑单测（[[Plan-20261204-063321]] §6）。
// isEntryTemplateValid 顶层 import { moment } from 'obsidian'，故配桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { buildEntryTemplateSeed, entryTemplateNameForDate } = await jiti.import(
	'../src/tasks-center/entry-template-from-entry.ts',
);

const seed = (content, line, project = '项目甲', name = '条目模板-20261204') =>
	buildEntryTemplateSeed(content, line, project, name);

/* ---------------- 名称：本地日期 + 补零 ---------------- */

test('entryTemplateNameForDate：固定名 + 本地日期 YYYYMMDD', () => {
	assert.equal(
		entryTemplateNameForDate(new Date(2026, 11, 4, 23, 30)),
		'条目模板-20261204',
	);
	assert.equal(
		entryTemplateNameForDate(new Date(2026, 0, 9)),
		'条目模板-20260109',
	);
});

/* ---------------- 控制项剥离 ---------------- */

const WITH_CONTROLS = [
	'- [x] 甲 #ioto/pin #ioto/repeat #ioto/depends/2 #ioto/turns/200 depends：[[乙]]',
	'      续写一',
	'      - [x] 子任务 #ioto/pin #ioto/repeat #ioto/depends/3',
].join('\n');

test('首行恒 [ ]；pin / repeat / 两种 depends 被剥，turns 保留', () => {
	const result = seed(WITH_CONTROLS, 0);
	assert.ok(result);
	assert.equal(
		result.content.split('\n')[0],
		'- [ ] 甲 #ioto/turns/200',
	);
	assert.ok(!result.content.includes('pin'));
	assert.ok(!result.content.includes('repeat'));
	assert.ok(!result.content.includes('depends'));
	assert.ok(result.content.includes('#ioto/turns/200'));
});

test('续写区与整棵子树随块带走，子树控制项同样被剥（勾选态沿用 duplicateBlockLines 口径）', () => {
	const result = seed(WITH_CONTROLS, 0);
	assert.ok(result);
	const lines = result.content.split('\n');
	assert.equal(lines.length, 3);
	assert.equal(lines[1], '      续写一');
	// 首行会被重置为 [ ]；子树行沿用 duplicateBlockLines 的既有语义，保留原勾选态。
	assert.equal(lines[2], '      - [x] 子任务');
});

test('选中子任务时只复制该子树，不带上父任务的正文', () => {
	const result = seed(WITH_CONTROLS, 2);
	assert.ok(result);
	assert.deepEqual(result.content.split('\n'), ['      - [ ] 子任务']);
});

/* ---------------- 项目范围 ---------------- */

test('无 Project → projects 为空数组（所有项目可用）', () => {
	const result = seed('- [ ] 甲', 0, '');
	assert.ok(result);
	assert.deepEqual(result.projects, []);
});

test('有 Project → 只预填当前项目首值', () => {
	const result = seed('- [ ] 甲', 0, '项目甲');
	assert.ok(result);
	assert.deepEqual(result.projects, ['项目甲']);
});

/* ---------------- 失败分支 ---------------- */

test('stale 行号 → null', () => {
	assert.equal(seed('- [ ] 甲', 999), null);
});

test('非任务行 → null', () => {
	assert.equal(seed('普通正文', 0), null);
});

test('空壳块（无正文无控制项）→ null（不产出空壳模板）', () => {
	assert.equal(seed('- [ ] ', 0), null);
});
