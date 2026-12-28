import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// task-name-completion.ts 经由 project-metadata.ts 间接依赖 obsidian 运行时，按既有惯例 alias 到桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});

const {
	TASK_NAME_COMPLETION_LIMIT,
	collectTaskNameSuggestions,
	extractTaskNameCompletionItems,
	getTaskNameCompletionItems,
	resolveTaskNameCompletionKey,
} = await jiti.import('../src/tasks-center/task-name-completion.ts');

const { TFile } = await jiti.import('./stubs/obsidian.mjs');

const ROOT = '3-任务';
const PROJECT = 'IOTO Task Center';

function file(path, mtime) {
	return { path, basename: path.split('/').pop().replace(/\.md$/, ''), mtime };
}

function labels(query, items) {
	return getTaskNameCompletionItems(query, items).map((item) => item.label);
}

/* ------------------------- 项目硬边界 ------------------------- */

test('严格限定当前项目：其它项目同名文件不入池，嵌套子目录归首段项目', () => {
	const files = [
		file('3-任务/IOTO Task Center/共用名.md', 100),
		file('3-任务/学习AI/共用名.md', 200),
		file('3-任务/IOTO Task Center/子目录/深层任务.md', 150),
		file('3-任务/IOTO Task Center 2/另一个项目.md', 300),
		file('1-输入/IOTO Task Center/库外同名.md', 400),
	];
	const items = extractTaskNameCompletionItems(files, ROOT, 'normal', PROJECT);
	assert.deepEqual(
		items.map((item) => item.label).sort(),
		['共用名', '深层任务'],
	);
	assert.equal(items.find((item) => item.label === '共用名').count, 1);
});

test('projectName 为空或不存在时返回 []，绝不回退全库', () => {
	const files = [file('3-任务/IOTO Task Center/某任务.md', 100)];
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'normal', '   '),
		[],
	);
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'normal', '不存在的项目'),
		[],
	);
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'normal', ''),
		[],
	);
});

/* ------------------------- 类型与反解 ------------------------- */

test('normal / plan / topic 三种反解与三语标记', () => {
	const files = [
		file('3-任务/IOTO Task Center/普通写法.md', 100),
		file('3-任务/IOTO Task Center/IOTO Task Center-计划-计划甲.md', 101),
		file('3-任务/IOTO Task Center/IOTO Task Center-計畫-計畫乙.md', 102),
		file('3-任务/IOTO Task Center/IOTO Task Center-Plan-PlanC.md', 103),
		file('3-任务/IOTO Task Center/IOTO Task Center-主题-主题甲.md', 104),
		file('3-任务/IOTO Task Center/IOTO Task Center-主題-主題乙.md', 105),
		file('3-任务/IOTO Task Center/IOTO Task Center-Subject-SubjectC.md', 106),
	];
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'normal', PROJECT).map(
			(item) => item.label,
		),
		['普通写法'],
	);
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'plan', PROJECT)
			.map((item) => item.label)
			.sort((a, b) => a.localeCompare(b)),
		['PlanC', '计划甲', '計畫乙'].sort((a, b) => a.localeCompare(b)),
	);
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'topic', PROJECT)
			.map((item) => item.label)
			.sort((a, b) => a.localeCompare(b)),
		['SubjectC', '主题甲', '主題乙'].sort((a, b) => a.localeCompare(b)),
	);
});

test('_project.md、日期任务与遗留周格式全部剔除', () => {
	const files = [
		file('3-任务/IOTO Task Center/_project.md', 100),
		file('3-任务/IOTO Task Center/IOTO Task Center-2026-12-28.md', 101),
		file('3-任务/IOTO Task Center/2026-W51.md', 102),
		file('3-任务/IOTO Task Center/2026-W-51.md', 103),
		file('3-任务/IOTO Task Center/2026年12月28日.md', 104),
		file('3-任务/IOTO Task Center/IOTO Task Center-计划-2026-06-24.md', 105),
		file('3-任务/IOTO Task Center/IOTO Task Center-主题-空.md', 106),
		file('3-任务/IOTO Task Center/真实任务.md', 107),
	];
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'normal', PROJECT).map(
			(item) => item.label,
		),
		['真实任务'],
	);
	// plan 标记优先于日期判定（同 inferTaskType），故此处反解为自定义名「2026-06-24」
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'plan', PROJECT).map(
			(item) => item.label,
		),
		['2026-06-24'],
	);
	assert.deepEqual(
		extractTaskNameCompletionItems(files, ROOT, 'topic', PROJECT).map(
			(item) => item.label,
		),
		['空'],
	);
});

/* ------------------------- 去重与排序 ------------------------- */

test('大小写不敏感去重、聚合 count 与最新 mtime，空 query 按次数→mtime 取前 8', () => {
	const files = [
		file('3-任务/IOTO Task Center/Alpha.md', 100),
		file('3-任务/IOTO Task Center/alpha.md', 200),
		file('3-任务/IOTO Task Center/ALPHA.md', 300),
		file('3-任务/IOTO Task Center/Beta.md', 400),
		file('3-任务/IOTO Task Center/Gamma.md', 500),
	];
	const items = extractTaskNameCompletionItems(files, ROOT, 'normal', PROJECT);
	assert.equal(items.length, 3);
	assert.equal(items[0].label, 'Alpha');
	assert.deepEqual(
		{ count: items[0].count, mtime: items[0].mtime },
		{ count: 3, mtime: 300 },
	);
	assert.deepEqual(labels('', items), ['Alpha', 'Gamma', 'Beta']);

	const many = Array.from({ length: 12 }, (_, i) =>
		file(`3-任务/IOTO Task Center/Task${i}.md`, 1000 + i),
	);
	assert.equal(labels('', extractTaskNameCompletionItems(many, ROOT, 'normal', PROJECT)).length, TASK_NAME_COMPLETION_LIMIT);
});

/* ------------------------- 查询匹配 ------------------------- */

test('前缀优先于子串、大小写不敏感、与输入完全相等时排除、上限 8', () => {
	const items = [
		{ label: '自动化落地', count: 1, mtime: 100 },
		{ label: '测试自动化', count: 10, mtime: 500 },
		{ label: 'AUTO-1', count: 2, mtime: 200 },
		{ label: 'auto-2', count: 3, mtime: 300 },
	];
	// 组内沿用「count 降序 → mtime 降序」：auto-2(3) 先于 AUTO-1(2)
	assert.deepEqual(labels('auto', items), ['auto-2', 'AUTO-1']);
	// 前缀「自动化落地」(1) 先于子串「测试自动化」(10)
	assert.deepEqual(labels('自动化', items), ['自动化落地', '测试自动化']);
	assert.deepEqual(labels('AUTO-1', items), []);
	assert.deepEqual(labels('不存在', items), []);

	const many = Array.from({ length: 12 }, (_, i) => ({
		label: `Search-${i}`,
		count: 1,
		mtime: 100 + i,
	}));
	assert.equal(labels('search', many).length, TASK_NAME_COMPLETION_LIMIT);
});

/* ------------------------- 按键仲裁 ------------------------- */

test('浮层关闭或无候选时不拦截；打开时正确仲裁 ↑↓/Enter/Tab/Esc', () => {
	for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']) {
		assert.equal(resolveTaskNameCompletionKey(key, { open: false, hasItems: true }), null);
	}
	for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab']) {
		assert.equal(resolveTaskNameCompletionKey(key, { open: true, hasItems: false }), null);
	}
	assert.equal(resolveTaskNameCompletionKey('Escape', { open: true, hasItems: false }), 'close');
	assert.equal(resolveTaskNameCompletionKey('ArrowDown', { open: true, hasItems: true }), 'next');
	assert.equal(resolveTaskNameCompletionKey('ArrowUp', { open: true, hasItems: true }), 'prev');
	assert.equal(resolveTaskNameCompletionKey('Enter', { open: true, hasItems: true }), 'accept');
	assert.equal(resolveTaskNameCompletionKey('Tab', { open: true, hasItems: true }), 'accept');
	assert.equal(resolveTaskNameCompletionKey('Escape', { open: true, hasItems: true }), 'close');
	assert.equal(resolveTaskNameCompletionKey('a', { open: true, hasItems: true }), null);
});

/* ------------------------- vault 薄适配 ------------------------- */

test('collectTaskNameSuggestions 从 app.vault.getMarkdownFiles() 映射后调用提取层', () => {
	const paths = [
		'3-任务/IOTO Task Center/已写过的任务.md',
		'3-任务/其它项目/已写过的任务.md',
	];
	const app = {
		vault: {
			getMarkdownFiles: () =>
				paths.map((path) => {
					const f = new TFile(path);
					f.stat = { mtime: 12345 };
					return f;
				}),
		},
	};
	assert.deepEqual(
		collectTaskNameSuggestions(app, ROOT, 'normal', PROJECT),
		[{ label: '已写过的任务', count: 1, mtime: 12345 }],
	);
});
