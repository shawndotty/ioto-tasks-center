import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

globalThis.window = globalThis;
globalThis.localStorage = {
	getItem: (key) => (key === 'language' ? 'en' : null),
};

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { planTaskNoteMove } = await jiti.import(
	'../src/tasks-center/task-note-project-move.ts',
);

function baseInput(overrides = {}) {
	return {
		sourcePath: '3-任务/A/A-主题-开发.md',
		basename: 'A-主题-开发',
		tasksRootPath: '3-任务',
		currentProject: 'A',
		targetProject: 'B',
		projectNames: ['A', 'B', 'C'],
		targetExists: false,
		outcomeRootPath: '4-成果',
		outcomeTargetExists: {},
		...overrides,
	};
}

// ---- 文件名前缀重建（计划 §P0 第 2 条：保留原标记文字，不重生成） ----

test('主题型：中文 / 繁中 / 英文标记都原样保留，只换项目名', () => {
	const cases = [
		['A-主题-开发', 'B-主题-开发.md'],
		['A-主題-開發', 'B-主題-開發.md'],
		['A-Subject-Dev', 'B-Subject-Dev.md'],
	];
	for (const [basename, expected] of cases) {
		const plan = planTaskNoteMove(baseInput({ basename }));
		assert.equal(plan.ok, true, basename);
		assert.equal(plan.taskType, 'topic', basename);
		assert.equal(plan.newFileName, expected, basename);
		assert.equal(plan.renamed, true, basename);
		assert.equal(plan.targetPath, `3-任务/B/${expected}`, basename);
	}
});

test('计划型：三种标记同样保留', () => {
	const cases = [
		['A-计划-V284', 'B-计划-V284.md'],
		['A-計畫-V284', 'B-計畫-V284.md'],
		['A-Plan-V284', 'B-Plan-V284.md'],
	];
	for (const [basename, expected] of cases) {
		const plan = planTaskNoteMove(baseInput({ basename }));
		assert.equal(plan.taskType, 'plan', basename);
		assert.equal(plan.newFileName, expected, basename);
	}
});

test('日期型：整段日期原样保留（含遗留周格式与中文日期）', () => {
	const cases = [
		['A-2026-06-24', 'B-2026-06-24.md'],
		['A-2026-47-W', 'B-2026-47-W.md'],
		['A-2026-11-17-W47', 'B-2026-11-17-W47.md'],
		['A-2026年6月24日', 'B-2026年6月24日.md'],
	];
	for (const [basename, expected] of cases) {
		const plan = planTaskNoteMove(baseInput({ basename }));
		assert.equal(plan.taskType, 'date', basename);
		assert.equal(plan.newFileName, expected, basename);
	}
});

test('普通型：整名不动，renamed=false', () => {
	const plan = planTaskNoteMove(
		baseInput({ basename: '随手记', sourcePath: '3-任务/A/随手记.md' }),
	);
	assert.equal(plan.ok, true);
	assert.equal(plan.taskType, 'normal');
	assert.equal(plan.newFileName, '随手记.md');
	assert.equal(plan.renamed, false);
	assert.equal(plan.targetPath, '3-任务/B/随手记.md');
});

test('主题/计划型缺尾段（如 `A-主题`）仍生成合法文件名', () => {
	const plan = planTaskNoteMove(baseInput({ basename: 'A-主题' }));
	assert.equal(plan.taskType, 'topic');
	assert.equal(plan.newFileName, 'B-主题.md');
});

// ---- 物理父文件夹判型（不用 frontmatter Project） ----

test('判型以 currentProject（物理父文件夹）为准：前缀不匹配则判普通型、不改名', () => {
	const plan = planTaskNoteMove(
		baseInput({ basename: 'A-主题-开发', currentProject: 'X' }),
	);
	assert.equal(plan.taskType, 'normal');
	assert.equal(plan.newFileName, 'A-主题-开发.md');
	assert.equal(plan.renamed, false);
});

test('无项目前缀但首段是标记词：仍判主题型并补目标项目前缀', () => {
	const plan = planTaskNoteMove(
		baseInput({ basename: '主题-开发', sourcePath: '3-任务/A/主题-开发.md' }),
	);
	assert.equal(plan.taskType, 'topic');
	assert.equal(plan.newFileName, 'B-主题-开发.md');
});

// ---- 错误码与门禁 ----

test('目标 = 当前项目：target-same（即使同名文件已存在也优先返回）', () => {
	const plan = planTaskNoteMove(
		baseInput({ targetProject: 'A', targetExists: true }),
	);
	assert.equal(plan.ok, false);
	assert.equal(plan.code, 'target-same');
});

test('目标同名文件已存在：name-conflict', () => {
	const plan = planTaskNoteMove(baseInput({ targetExists: true }));
	assert.equal(plan.ok, false);
	assert.equal(plan.code, 'name-conflict');
});

test('根缺失：tasksRootPath 为空 → root-missing', () => {
	const plan = planTaskNoteMove(baseInput({ tasksRootPath: '' }));
	assert.equal(plan.ok, false);
	assert.equal(plan.code, 'root-missing');
});

test('非任务笔记：根目录外的文件 / _project.md / 非 md → not-task-note', () => {
	for (const overrides of [
		{ sourcePath: '1-输入/外部.md' },
		{ basename: '_project', sourcePath: '3-任务/A/_project.md' },
		{
			basename: 'notes',
			extension: 'txt',
			sourcePath: '3-任务/A/notes.txt',
		},
	]) {
		const plan = planTaskNoteMove(baseInput(overrides));
		assert.equal(plan.ok, false, JSON.stringify(overrides));
		assert.equal(plan.code, 'not-task-note', JSON.stringify(overrides));
	}
});

test('存档项目：target-hidden 与 target-not-found 分开返回', () => {
	const hidden = planTaskNoteMove(
		baseInput({ hiddenProjectNames: ['B'] }),
	);
	assert.equal(hidden.code, 'target-hidden');

	const missing = planTaskNoteMove(
		baseInput({ targetProject: 'D', projectNames: ['A', 'B', 'C'] }),
	);
	assert.equal(missing.code, 'target-not-found');
});

// ---- 属性与出链 ----

test('多值 Project 收敛为单值 [target]，原值保留在 previousProjectValues 供提示', () => {
	const plan = planTaskNoteMove(
		baseInput({ previousProjectValues: ['A', 'C', '甲'] }),
	);
	assert.deepEqual(plan.projectValues, ['B']);
	assert.deepEqual(plan.previousProjectValues, ['A', 'C', '甲']);
});

test('出链：过滤自身 / 非 md / _project.md，排序去重', () => {
	const plan = planTaskNoteMove(
		baseInput({
			resolvedLinks: {
				'3-任务/A/A-主题-开发.md': {
					'3-任务/A/A-主题-开发.md': 1, // 自身
					'3-任务/A/_project.md': 1, // 元数据
					'2-输出/附件.png': 1, // 非 md
					'4-成果/Z/报告.md': 1,
					'3-任务/A/另一任务.md': 2,
				},
			},
		}),
	);
	assert.deepEqual(plan.outgoingLinks, [
		'3-任务/A/另一任务.md',
		'4-成果/Z/报告.md',
	]);
});

test('出链：无 resolvedLinks 时为空数组', () => {
	const plan = planTaskNoteMove(baseInput());
	assert.deepEqual(plan.outgoingLinks, []);
});

test('sourcePath / tasksRootPath 带反斜杠与尾斜杠时归一化后再判型', () => {
	const plan = planTaskNoteMove(
		baseInput({
			sourcePath: '3-任务\\A\\A-主题-开发.md',
			tasksRootPath: '3-任务/',
		}),
	);
	assert.equal(plan.ok, true);
	assert.equal(plan.sourcePath, '3-任务/A/A-主题-开发.md');
	assert.equal(plan.targetPath, '3-任务/B/B-主题-开发.md');
});

// ---- 成果出链元数据（Plan-20261205-173820 §P0；编排搬迁走真机） ----

function withOutgoingOutcomes(paths, overrides = {}) {
	const source = '3-任务/A/A-主题-开发.md';
	return baseInput({
		resolvedLinks: {
			[source]: Object.fromEntries(paths.map((p) => [p, 1])),
		},
		...overrides,
	});
}

test('成果出链：标准 4-成果/项目/类型/文件 → 算出类型、搬移目标与类型文件夹', () => {
	const path = '4-成果/A/Research/X.md';
	const plan = planTaskNoteMove(withOutgoingOutcomes([path]));
	assert.deepEqual(plan.outgoingOutcomes, [
		{
			path,
			outcomeType: 'Research',
			targetPath: '4-成果/B/Research/X.md',
			folderPath: '4-成果/B/Research',
			conflict: false,
		},
	]);
});

test('成果出链：2-输出 等根外路径不进成果清单，但仍留在普通出链里', () => {
	const path = '2-输出/A/草稿.md';
	const plan = planTaskNoteMove(withOutgoingOutcomes([path]));
	assert.deepEqual(plan.outgoingOutcomes, []);
	assert.deepEqual(plan.outgoingLinks, [path]);
});

test('成果出链：成果直接放项目根下（parts<3）→ 无类型、无搬移目标', () => {
	const path = '4-成果/A/X.md';
	const plan = planTaskNoteMove(withOutgoingOutcomes([path]));
	assert.deepEqual(plan.outgoingOutcomes, [
		{ path, outcomeType: '', targetPath: '', folderPath: '', conflict: false },
	]);
});

test('成果出链：类型下含子文件夹 → 保留原层级', () => {
	const path = '4-成果/A/报告/子目录/X.md';
	const plan = planTaskNoteMove(withOutgoingOutcomes([path]));
	assert.equal(plan.outgoingOutcomes[0].outcomeType, '报告');
	assert.equal(plan.outgoingOutcomes[0].targetPath, '4-成果/B/报告/子目录/X.md');
	assert.equal(plan.outgoingOutcomes[0].folderPath, '4-成果/B/报告/子目录');
});

test('成果出链：outcomeTargetExists 命中目标 → conflict=true', () => {
	const path = '4-成果/A/Research/X.md';
	const plan = planTaskNoteMove(
		withOutgoingOutcomes([path], {
			outcomeTargetExists: { '4-成果/B/Research/X.md': true },
		}),
	);
	assert.equal(plan.outgoingOutcomes[0].conflict, true);
});

test('成果出链：自定义 outcomeRootPath → 识别与搬移目标都走自定义根', () => {
	const path = '我的成果/A/Report/Y.md';
	const plan = planTaskNoteMove(
		withOutgoingOutcomes([path], { outcomeRootPath: '我的成果' }),
	);
	assert.deepEqual(plan.outgoingOutcomes, [
		{
			path,
			outcomeType: 'Report',
			targetPath: '我的成果/B/Report/Y.md',
			folderPath: '我的成果/B/Report',
			conflict: false,
		},
	]);
});
