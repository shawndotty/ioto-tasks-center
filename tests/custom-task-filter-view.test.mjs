import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

globalThis.window = {
	localStorage: { getItem: () => 'en' },
};

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { parseViewState } = await jiti.import(
	'../src/views/tasks-center/constants.ts',
);
const { getTasksForActiveTab, getVisibleTasks } = await jiti.import(
	'../src/views/tasks-center/task-list-queries.ts',
);
const { getTaskFilterCounts, updateTaskTabCounts } = await jiti.import(
	'../src/views/tasks-center/task-search-ops.ts',
);
const { resolveActiveTaskFilterTab, resolveVisibleTaskFilterTabs } =
	await jiti.import('../src/views/task-filter-tabs.ts');

function createTask(title, options = {}) {
	return {
		name: `${title}.md`,
		basename: title,
		title,
		path: `3-任务/项目A/${title}.md`,
		mtime: options.mtime ?? 100,
		ctime: 100,
		size: 0,
		starred: options.starred ?? false,
		priority: options.priority,
		status: {
			key: options.status ?? 'todo',
			label: '',
			totalTaskCount: 0,
			completedTaskCount: 0,
			summary: '',
		},
		upTaskTitles: [],
		propertyValues: options.propertyValues ?? {},
		content: options.content ?? '',
	};
}

const CUSTOM_CONFIG = {
	id: 'custom:abc',
	label: 'Alpha 且未完成',
	matchMode: 'all',
	conditions: [
		{ id: 'c1', fieldType: 'title', operator: 'contains', value: 'Alpha' },
		{ id: 'c2', fieldType: 'status', operator: 'notEquals', value: 'completed' },
	],
};

function createFakeView(overrides = {}) {
	const tasks = [
		createTask('Alpha-1'),
		createTask('Alpha-2 完成', { status: 'completed' }),
		createTask('Beta 未完成'),
	];
	return {
		tasks,
		activeTaskFilterTab: 'custom:abc',
		taskSearchQuery: '',
		taskFilterCountsCache: null,
		getCustomTaskFilterTabs: () => [CUSTOM_CONFIG],
		getCustomTaskFilterProps: (task) => task.propertyValues ?? {},
		applyTaskSearch: (list) =>
			overrides.searchMatchTitles
				? list.filter((t) => overrides.searchMatchTitles.includes(t.title))
				: list,
		getTaskListTimeFilter: () => 'none',
		...overrides,
	};
}

test('parseViewState 接受内置与 custom: id、拒绝未知 tab', () => {
	assert.equal(parseViewState({ activeTaskFilterTab: 'core' }).activeTaskFilterTab, 'core');
	assert.equal(
		parseViewState({ activeTaskFilterTab: 'custom:xyz' }).activeTaskFilterTab,
		'custom:xyz',
	);
	assert.equal(
		parseViewState({ activeTaskFilterTab: 'unknown-tab' }).activeTaskFilterTab,
		undefined,
	);
	assert.equal(parseViewState({ activeTaskFilterTab: 'custom:' }).activeTaskFilterTab, undefined);
});

test('自定义 tab 被删除或隐藏后回退到可见首项', () => {
	const customTabs = [CUSTOM_CONFIG];
	const visible = resolveVisibleTaskFilterTabs([], customTabs);
	assert.equal(resolveActiveTaskFilterTab('custom:abc', visible), 'custom:abc');
	const afterDelete = resolveVisibleTaskFilterTabs([], []);
	assert.equal(resolveActiveTaskFilterTab('custom:abc', afterDelete), 'core');
});

test('getTasksForActiveTab 自定义分支与搜索叠加，缺失配置瞬态放行', () => {
	const view = createFakeView();
	const filtered = getTasksForActiveTab(view);
	assert.deepEqual(filtered.map((t) => t.title), ['Alpha-1']);

	const viewWithSearch = createFakeView({
		searchMatchTitles: ['Alpha-1', 'Beta 未完成'],
	});
	// getVisibleTasks 调 view.getTasksForActiveTab()，这里挂薄委托
	viewWithSearch.getTasksForActiveTab = () => getTasksForActiveTab(viewWithSearch);
	viewWithSearch.getVisibleTasks = () => getVisibleTasks(viewWithSearch);
	const visible = viewWithSearch.getVisibleTasks();
	assert.deepEqual(visible.map((t) => t.title), ['Alpha-1']);

	const deletedView = createFakeView({ getCustomTaskFilterTabs: () => [] });
	assert.equal(getTasksForActiveTab(deletedView).length, 3);
});

test('自定义属性条件走 view.getCustomTaskFilterProps 合并 frontmatter 数组', () => {
	const config = {
		id: 'custom:prop',
		label: '属性筛选',
		matchMode: 'all',
		conditions: [
			{ id: 'p', fieldType: 'property', propertyKey: 'Project', operator: 'contains', value: 'Alpha' },
		],
	};
	const view = createFakeView({
		activeTaskFilterTab: 'custom:prop',
		getCustomTaskFilterTabs: () => [config],
		getCustomTaskFilterProps: (task) => ({
			...task.propertyValues,
			Project: task.title.includes('Beta') ? ['Alpha'] : ['Gamma'],
		}),
	});
	assert.deepEqual(
		getTasksForActiveTab(view).map((t) => t.title),
		['Beta 未完成'],
	);
});

test('getTaskFilterCounts 缓存 key 纳入自定义配置序列化，改条件立即重算', () => {
	const view = createFakeView();
	const first = getTaskFilterCounts(view);
	assert.equal(first['custom:abc'], 1);
	assert.equal(first.all, 3);
	const second = getTaskFilterCounts(view);
	assert.equal(first, second, '相同配置命中同一缓存对象');

	view.getCustomTaskFilterTabs = () => [
		{
			...CUSTOM_CONFIG,
			conditions: [
				{ id: 'c1', fieldType: 'title', operator: 'contains', value: 'Beta' },
			],
		},
	];
	const third = getTaskFilterCounts(view);
	assert.notEqual(third, first);
	assert.equal(third['custom:abc'], 1);
});

test('嵌套第 2 层子组里的数组属性条件通过递归 needsProps 走 props 且角标计数一致', () => {
	const config = {
		id: 'custom:nested-prop',
		label: '嵌套属性筛选',
		matchMode: 'all',
		conditions: [
			{ id: 't1', fieldType: 'title', operator: 'contains', value: '任务' },
			{
				id: 'g1',
				kind: 'group',
				matchMode: 'any',
				conditions: [
					{ id: 'p1', fieldType: 'property', propertyKey: 'Project', operator: 'contains', value: 'IOTO' },
					{
						id: 'g2',
						kind: 'group',
						matchMode: 'all',
						conditions: [
							{ id: 'p2', fieldType: 'property', propertyKey: 'tags', operator: 'contains', value: '归档' },
						],
					},
				],
			},
		],
	};
	const frontmatterByTitle = {
		'任务A': { Project: ['IOTO'], tags: ['工作'] },
		'任务B': { Project: ['Other'], tags: ['归档'] },
		'任务C': { Project: ['Other'], tags: ['工作'] },
		'其他': { Project: ['IOTO'], tags: [] },
	};
	const tasks = Object.keys(frontmatterByTitle).map((title) =>
		createTask(title, { propertyValues: { Project: 'scalar-wrong' } }),
	);
	let propsCalls = 0;
	const view = createFakeView({
		tasks,
		activeTaskFilterTab: 'custom:nested-prop',
		taskSearchQuery: '',
		getCustomTaskFilterTabs: () => [config],
		getCustomTaskFilterProps: (task) => {
			propsCalls += 1;
			return frontmatterByTitle[task.title] ?? {};
		},
	});
	const matched = getTasksForActiveTab(view);
	assert.deepEqual(matched.map((t) => t.title).sort(), ['任务A', '任务B']);
	assert.ok(propsCalls >= tasks.length, '深层含 property 条件时应走 getCustomTaskFilterProps');
	const counts = getTaskFilterCounts(view);
	assert.equal(counts['custom:nested-prop'], matched.length);
});

test('updateTaskTabCounts 不被内置守卫拦截，更新自定义按钮角标', () => {
	const customCountEl = {
		text: '0',
		setText(value) {
			this.text = value;
		},
	};
	const builtinCountEl = {
		text: '0',
		setText(value) {
			this.text = value;
		},
	};
	const customButton = {
		dataset: { tabKey: 'custom:abc' },
		querySelector: () => customCountEl,
	};
	const builtinButton = {
		dataset: { tabKey: 'core' },
		querySelector: () => builtinCountEl,
	};
	const unknownButton = {
		dataset: { tabKey: 'unknown' },
		querySelector: () => customCountEl,
	};

	updateTaskTabCounts({
		contentEl: {
			querySelectorAll: () => [customButton, builtinButton, unknownButton],
			querySelector: () => null,
		},
		getTaskFilterCounts: () => ({ core: 7, 'custom:abc': 5 }),
	});
	assert.equal(customCountEl.text, '5');
	assert.equal(builtinCountEl.text, '7');
});

test('getTaskFilterCounts 只统计当前项目适用的自定义标签，切项目使缓存失效且全量 getter 不变', () => {
	const general = {
		id: 'custom:g',
		label: '通用',
		matchMode: 'all',
		conditions: [{ id: 'g1', fieldType: 'title', operator: 'contains', value: 'Alpha' }],
	};
	const onlyA = {
		id: 'custom:x',
		label: '仅A',
		matchMode: 'all',
		projectNames: ['A'],
		conditions: [{ id: 'x1', fieldType: 'title', operator: 'contains', value: 'Alpha' }],
	};
	const onlyB = {
		id: 'custom:y',
		label: '仅B',
		matchMode: 'all',
		projectNames: ['B'],
		conditions: [{ id: 'y1', fieldType: 'title', operator: 'contains', value: 'Beta' }],
	};
	const allThree = [general, onlyA, onlyB];
	const view = createFakeView({
		selectedProject: 'A',
		getCustomTaskFilterTabs: () => allThree,
	});

	const inA = getTaskFilterCounts(view);
	assert.equal(inA['custom:g'], 2);
	assert.equal(inA['custom:x'], 2);
	assert.ok(!('custom:y' in inA));

	view.selectedProject = 'B';
	const inB = getTaskFilterCounts(view);
	assert.equal(inB['custom:g'], 2);
	assert.equal(inB['custom:y'], 1);
	assert.ok(!('custom:x' in inB));

	assert.equal(view.getCustomTaskFilterTabs(), allThree);
	assert.equal(view.getCustomTaskFilterTabs().length, 3);
});
