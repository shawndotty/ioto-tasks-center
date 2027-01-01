import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 打开任务视图收集与排序单测（[[Plan-20261218-112024]] §六）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const { collectOpenTaskViewFiles, orderTaskCandidates } = await jiti.import(
	'../src/tasks-center/open-task-views.ts',
);

const SOURCE = '1-输入/源笔记.md';
const TASKS_ROOT = '3-任务';

function file(path) {
	return new TFile(path);
}

function taskLeaf(path, parent) {
	return {
		parent,
		view: {
			getViewType: () => 'IOTOTask',
			file: path ? file(path) : null,
		},
		getViewState: () => ({
			type: 'IOTOTask',
			state: path ? { file: path } : {},
		}),
	};
}

function delayedTaskLeaf(path, parent) {
	return {
		parent,
		view: { getViewType: () => 'empty' },
		getViewState: () => ({ type: 'IOTOTask', state: { file: path } }),
	};
}

function placeholderTaskLeaf(path, parent) {
	return {
		parent,
		view: null,
		getViewState: () => ({ type: 'IOTOTask', state: { file: path } }),
	};
}

function markdownLeaf(path, parent) {
	return {
		parent,
		view: {
			getViewType: () => 'markdown',
			file: file(path),
		},
		getViewState: () => ({ type: 'markdown', state: { file: path } }),
	};
}

function makeApp({
	leaves = [],
	extraLeaves = [],
	activeLeaf = null,
	files = [],
} = {}) {
	const store = new Map(files.map((item) => [item.path, item]));
	return {
		vault: {
			getAbstractFileByPath: (path) => store.get(path) ?? null,
			getMarkdownFiles: () => files,
		},
		workspace: {
			activeLeaf,
			iterateAllLeaves: (cb) => {
				for (const leaf of leaves) {
					cb(leaf);
				}
			},
		},
		extraWorkspaces: extraLeaves.map((workspaceLeaves) => ({
			iterateAllLeaves: (cb) => {
				for (const leaf of workspaceLeaves) {
					cb(leaf);
				}
			},
		})),
	};
}

test('orderTaskCandidates：打开项在前并保持给定顺序，其余保持原顺序且不修改输入', () => {
	const a = file('3-任务/项目/tA.md');
	const b = file('3-任务/项目/tB.md');
	const c = file('3-任务/项目/tC.md');
	const input = Object.freeze([a, b, c]);

	const ordered = orderTaskCandidates(input, [c.path, '3-任务/项目/不存在.md', a.path, c.path]);
	assert.deepEqual(
		ordered.map((item) => item.path),
		[c.path, a.path, b.path],
	);
	assert.deepEqual(
		input.map((item) => item.path),
		[a.path, b.path, c.path],
	);

	assert.deepEqual(
		orderTaskCandidates(input, []).map((item) => item.path),
		[a.path, b.path, c.path],
	);
});

test('orderTaskCandidates：输入重复路径去重且保留首次出现', () => {
	const a = file('3-任务/项目/tA.md');
	const b = file('3-任务/项目/tB.md');
	const ordered = orderTaskCandidates([a, b, a], [b.path, a.path]);
	assert.deepEqual(
		ordered.map((item) => item.path),
		[b.path, a.path],
	);
});

test('collectOpenTaskViewFiles：识别任务视图（getViewType 与延迟视图回退），忽略非任务叶', () => {
	const t1 = file('3-任务/项目/t1.md');
	const t2 = file('3-任务/项目/t2.md');
	const t3 = file('3-任务/项目/t3.md');
	const app = makeApp({
		files: [t1, t2, t3],
		leaves: [
			markdownLeaf(SOURCE),
			taskLeaf(t1.path),
			delayedTaskLeaf(t2.path),
			placeholderTaskLeaf(t3.path),
		],
	});

	const files = collectOpenTaskViewFiles(app, { tasksRootPath: TASKS_ROOT });
	assert.deepEqual(
		files.map((item) => item.path),
		[t1.path, t2.path, t3.path],
	);
});

test('collectOpenTaskViewFiles：同一任务文件多叶去重', () => {
	const t1 = file('3-任务/项目/t1.md');
	const app = makeApp({
		files: [t1],
		leaves: [taskLeaf(t1.path), taskLeaf(t1.path), delayedTaskLeaf(t1.path)],
	});

	const files = collectOpenTaskViewFiles(app, { tasksRootPath: TASKS_ROOT });
	assert.deepEqual(
		files.map((item) => item.path),
		[t1.path],
	);
});

test('collectOpenTaskViewFiles：过滤失效路径 / _project.md / 任务根外 / 源笔记自身', () => {
	const valid = file('3-任务/项目/有效.md');
	const project = file('3-任务/项目A/_project.md');
	const outside = file('2-输出/外部.md');
	const sourceTask = file('3-任务/项目/源任务.md');
	const app = makeApp({
		files: [valid, project, outside, sourceTask],
		leaves: [
			taskLeaf('3-任务/项目/不存在.md'),
			taskLeaf(project.path),
			taskLeaf(outside.path),
			taskLeaf(sourceTask.path),
			taskLeaf(valid.path),
		],
	});

	const files = collectOpenTaskViewFiles(app, {
		tasksRootPath: TASKS_ROOT,
		sourcePath: sourceTask.path,
	});
	assert.deepEqual(
		files.map((item) => item.path),
		[valid.path],
	);
});

test('collectOpenTaskViewFiles：排序为同标签组 → 主工作区其余 → popout', () => {
	const sameGroup = {};
	const otherGroup = {};
	const same = file('3-任务/项目/同组.md');
	const other = file('3-任务/项目/其他.md');
	const pop = file('3-任务/项目/弹出.md');
	const activeLeaf = markdownLeaf(SOURCE, sameGroup);
	const app = makeApp({
		files: [same, other, pop],
		activeLeaf,
		leaves: [
			taskLeaf(other.path, otherGroup),
			taskLeaf(same.path, sameGroup),
		],
		extraLeaves: [[taskLeaf(pop.path)]],
	});

	const files = collectOpenTaskViewFiles(app, {
		tasksRootPath: TASKS_ROOT,
		extraWorkspaces: app.extraWorkspaces,
	});
	assert.deepEqual(
		files.map((item) => item.path),
		[same.path, other.path, pop.path],
	);
});

test('collectOpenTaskViewFiles：extraWorkspaces 合并并按路径去重', () => {
	const main = file('3-任务/项目/主.md');
	const pop = file('3-任务/项目/弹出.md');
	const app = makeApp({
		files: [main, pop],
		leaves: [taskLeaf(main.path)],
		extraLeaves: [[taskLeaf(main.path), taskLeaf(pop.path)]],
	});

	const files = collectOpenTaskViewFiles(app, {
		tasksRootPath: TASKS_ROOT,
		extraWorkspaces: app.extraWorkspaces,
	});
	assert.deepEqual(
		files.map((item) => item.path),
		[main.path, pop.path],
	);
});

test('collectOpenTaskViewFiles：activeLeaf 缺失时保持扫描顺序', () => {
	const first = file('3-任务/项目/一.md');
	const second = file('3-任务/项目/二.md');
	const app = makeApp({
		files: [first, second],
		activeLeaf: null,
		leaves: [
			taskLeaf(first.path, {}),
			taskLeaf(second.path, {}),
		],
	});

	const files = collectOpenTaskViewFiles(app, {
		tasksRootPath: TASKS_ROOT,
		activeLeaf: null,
	});
	assert.deepEqual(
		files.map((item) => item.path),
		[first.path, second.path],
	);
});

/* ------------------------------------------------------------------ *
 * 按目标路径收集活任务视图：collectOpenTaskViewsForFile
 * （[[Research-20270101-222155]] 方案 A / [[Plan-20270101-222555]] S5）
 * ------------------------------------------------------------------ */

const { collectOpenTaskViewsForFile } = await jiti.import(
	'../src/tasks-center/open-task-views.ts',
);

function liveTaskLeaf(path, view) {
	return {
		parent: null,
		view: view ?? {
			getViewType: () => 'IOTOTask',
			file: path ? file(path) : null,
		},
		getViewState: () => ({
			type: 'IOTOTask',
			state: path ? { file: path } : {},
		}),
	};
}

test('collectOpenTaskViewsForFile：主工作区 + popout 命中同一路径都收集，按实例去重', () => {
	const main = {
		getViewType: () => 'IOTOTask',
		file: { path: '3-任务/项目/t1.md' },
	};
	const pop = {
		getViewType: () => 'IOTOTask',
		file: { path: '3-任务/项目/t1.md' },
	};
	const app = {
		workspace: {
			iterateAllLeaves: (cb) => {
				cb(liveTaskLeaf('3-任务/项目/t1.md', main));
				cb(liveTaskLeaf('3-任务/项目/t1.md', main));
			},
		},
	};
	const extraWorkspaces = [
		{
			iterateAllLeaves: (cb) => {
				cb(liveTaskLeaf('3-任务/项目/t1.md', pop));
			},
		},
	];

	const views = collectOpenTaskViewsForFile(
		app,
		'3-任务/项目/t1.md',
		extraWorkspaces,
	);
	assert.equal(views.length, 2);
	assert.equal(views[0], main);
	assert.equal(views[1], pop);
});

test('collectOpenTaskViewsForFile：其它文件 / markdown / 延迟 / 占位叶不收集也不报错', () => {
	const other = {
		getViewType: () => 'IOTOTask',
		file: { path: '3-任务/项目/其它.md' },
	};
	const app = {
		workspace: {
			iterateAllLeaves: (cb) => {
				cb(liveTaskLeaf('3-任务/项目/其它.md', other));
				cb(markdownLeaf('3-任务/项目/t1.md'));
				cb(delayedTaskLeaf('3-任务/项目/t1.md'));
				cb(placeholderTaskLeaf('3-任务/项目/t1.md'));
			},
		},
	};

	const views = collectOpenTaskViewsForFile(app, '3-任务/项目/t1.md');
	assert.deepEqual(views, []);
});
