import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	getTaskFilterTabDefinitions,
	getTaskFilterTabs,
	getTaskFilterCounts,
	isTaskCreatedToday,
	isTaskFilterTab,
	matchesTaskFilterTab,
	normalizeHiddenTaskFilterTabs,
	resolveActiveTaskFilterTab,
	resolveVisibleTaskFilterTabs,
	setTaskFilterTabVisible,
} = await jiti.import('../src/views/task-filter-tabs.ts');

function createTask(title, options = {}) {
	return {
		name: `${title}.md`,
		basename: title,
		title,
		path: `3-任务/项目A/${title}.md`,
		mtime: options.mtime ?? 0,
		ctime: options.ctime ?? 0,
		size: options.size ?? 0,
		starred: options.starred ?? false,
		status: options.status ?? {
			key: 'todo',
			label: '待开始',
			totalTaskCount: 0,
			completedTaskCount: 0,
			summary: '未识别到复选框任务',
		},
		upTaskTitles: options.upTaskTitles ?? [],
		propertyValues: options.propertyValues ?? {},
	};
}

const TODAY = new Date(2026, 4, 30, 10, 0, 0);

test('today 是合法的任务筛选 tab', () => {
	assert.equal(isTaskFilterTab('today'), true);
});

test('core 是合法的任务筛选 tab', () => {
	assert.equal(isTaskFilterTab('core'), true);
});

test('任务筛选 tab 默认顺序以 core 开头', () => {
	assert.deepEqual(
		getTaskFilterTabs().map((tab) => tab.key),
		['core', 'today', 'incomplete', 'completed', 'all'],
	);
});

test('今天创建的任务会匹配 today tab', () => {
	const task = createTask('今天任务', {
		ctime: new Date(2026, 4, 30, 8, 30, 0).getTime(),
	});

	assert.equal(isTaskCreatedToday(task, TODAY), true);
	assert.equal(matchesTaskFilterTab(task, 'today', TODAY), true);
});

test('非今天创建的任务不会匹配 today tab', () => {
	const task = createTask('昨天任务', {
		ctime: new Date(2026, 4, 29, 23, 59, 59).getTime(),
	});

	assert.equal(isTaskCreatedToday(task, TODAY), false);
	assert.equal(matchesTaskFilterTab(task, 'today', TODAY), false);
});

test('Starred 为 true 的任务会匹配 core tab', () => {
	const task = createTask('核心任务', {
		starred: true,
	});

	assert.equal(matchesTaskFilterTab(task, 'core', TODAY), true);
});

test('Starred 为 false 的任务不会匹配 core tab', () => {
	const task = createTask('普通任务');

	assert.equal(matchesTaskFilterTab(task, 'core', TODAY), false);
});

test('today tab 计数只统计今天创建的任务', () => {
	const tasks = [
		createTask('今天任务A', {
			ctime: new Date(2026, 4, 30, 8, 0, 0).getTime(),
		}),
		createTask('今天任务B', {
			ctime: new Date(2026, 4, 30, 18, 0, 0).getTime(),
			status: {
				key: 'completed',
				label: '已完成',
				totalTaskCount: 1,
				completedTaskCount: 1,
				summary: '1/1 项已完成',
			},
		}),
		createTask('昨天任务', {
			ctime: new Date(2026, 4, 29, 12, 0, 0).getTime(),
			starred: true,
		}),
	];

	assert.deepEqual(getTaskFilterCounts(tasks, TODAY), {
		today: 2,
		incomplete: 2,
		completed: 1,
		all: 3,
		core: 1,
	});
});

test('未配置隐藏名单时可见 tab 为全部 5 个且按注册表顺序', () => {
	assert.deepEqual(
		resolveVisibleTaskFilterTabs([]).map((tab) => tab.key),
		['core', 'today', 'incomplete', 'completed', 'all'],
	);
});

test('隐藏 core 后可见 tab 少一项且不含 core', () => {
	const visible = resolveVisibleTaskFilterTabs(['core']);

	assert.deepEqual(
		visible.map((tab) => tab.key),
		['today', 'incomplete', 'completed', 'all'],
	);
});

test('隐藏全部 tab 时兜底返回 core，绝不返回空数组', () => {
	const visible = resolveVisibleTaskFilterTabs([
		'core',
		'today',
		'incomplete',
		'completed',
		'all',
	]);

	assert.deepEqual(
		visible.map((tab) => tab.key),
		['core'],
	);
});

test('隐藏名单归一化会丢弃非法项、去重并按注册表排序', () => {
	assert.deepEqual(
		normalizeHiddenTaskFilterTabs(['core', 'core', '不存在', 123]),
		['core'],
	);
	assert.deepEqual(normalizeHiddenTaskFilterTabs(undefined), []);
	assert.deepEqual(
		normalizeHiddenTaskFilterTabs(['all', 'core', 'today']),
		['core', 'today', 'all'],
	);
});

test('隐藏名单归一化发现全部被隐藏时回落成空数组', () => {
	assert.deepEqual(
		normalizeHiddenTaskFilterTabs([
			'all',
			'completed',
			'incomplete',
			'today',
			'core',
		]),
		[],
	);
});

test('只剩一个可见 tab 时无法再关闭它', () => {
	assert.deepEqual(
		setTaskFilterTabVisible(['core', 'incomplete', 'completed', 'all'], 'today', false),
		['core', 'incomplete', 'completed', 'all'],
	);
});

test('切换单个 tab 可见性返回按注册表顺序的新名单', () => {
	assert.deepEqual(setTaskFilterTabVisible(['core'], 'today', false), [
		'core',
		'today',
	]);
	assert.deepEqual(setTaskFilterTabVisible(['core', 'today'], 'today', true), [
		'core',
	]);
});

test('激活 tab 不可见时回退到可见列表首项', () => {
	const visible = resolveVisibleTaskFilterTabs(['core', 'completed']);

	assert.equal(resolveActiveTaskFilterTab('completed', visible), 'today');
	assert.equal(resolveActiveTaskFilterTab('today', visible), 'today');
});

const CUSTOM_TABS = [
	{
		id: 'custom:c1',
		label: 'Alpha标签',
		matchMode: 'all',
		conditions: [{ id: 'c1', fieldType: 'title', operator: 'contains', value: 'Alpha' }],
	},
	{
		id: 'custom:c2',
		label: '完成但非星标',
		matchMode: 'all',
		conditions: [{ id: 'c2', fieldType: 'status', operator: 'equals', value: 'completed' }],
	},
];

test('isTaskFilterTab 只认内置 5 项，自定义 id 不混入', () => {
	assert.equal(isTaskFilterTab('custom:x'), false);
	assert.equal(isTaskFilterTab('custom:c1'), false);
});

test('混合注册表：内置固定在前，自定义按数组顺序跟在后面', () => {
	const definitions = getTaskFilterTabDefinitions(CUSTOM_TABS);
	assert.deepEqual(definitions.slice(5).map((d) => d.kind), ['custom', 'custom']);
	assert.equal(definitions[0].kind, 'builtin');
	const defs = getTaskFilterTabs(CUSTOM_TABS);
	assert.deepEqual(defs.map((tab) => tab.key), [
		'core', 'today', 'incomplete', 'completed', 'all', 'custom:c1', 'custom:c2',
	]);
	assert.equal(defs[5].label, 'Alpha标签');
});

test('混合显隐：可见解析、全隐藏兜底 core', () => {
	assert.deepEqual(
		resolveVisibleTaskFilterTabs(['core', 'today'], CUSTOM_TABS).map((tab) => tab.key),
		['incomplete', 'completed', 'all', 'custom:c1', 'custom:c2'],
	);
	assert.deepEqual(
		resolveVisibleTaskFilterTabs(
			['core', 'today', 'incomplete', 'completed', 'all'],
			CUSTOM_TABS,
		).map((tab) => tab.key),
		['custom:c1', 'custom:c2'],
	);
	assert.deepEqual(
		resolveVisibleTaskFilterTabs(
			[...Object.values(['core', 'today', 'incomplete', 'completed', 'all']), 'custom:c1', 'custom:c2'],
			CUSTOM_TABS,
		).map((tab) => tab.key),
		['core'],
	);
});

test('混合隐藏名单归一化：保留合法自定义、剔除已删 id、不误判 5 内置全隐藏、全 7 隐藏回落 []', () => {
	assert.deepEqual(
		normalizeHiddenTaskFilterTabs(['custom:c1', 'custom:deleted', 'unknown', 'core'], CUSTOM_TABS),
		['core', 'custom:c1'],
	);
	assert.deepEqual(
		normalizeHiddenTaskFilterTabs(
			['core', 'today', 'incomplete', 'completed', 'all'],
			CUSTOM_TABS,
		),
		['core', 'today', 'incomplete', 'completed', 'all'],
	);
	assert.deepEqual(
		normalizeHiddenTaskFilterTabs(
			['core', 'today', 'incomplete', 'completed', 'all', 'custom:c1', 'custom:c2'],
			CUSTOM_TABS,
		),
		[],
	);
});

test('setTaskFilterTabVisible：仅剩自定义可见时不可关，隐藏全部内置只留自定义可行', () => {
	const fiveHidden = ['core', 'today', 'incomplete', 'completed', 'all'];
	assert.deepEqual(
		setTaskFilterTabVisible(fiveHidden, 'custom:c2', false, CUSTOM_TABS),
		[...fiveHidden, 'custom:c2'],
	);
	assert.deepEqual(
		setTaskFilterTabVisible([...fiveHidden, 'custom:c1'], 'custom:c2', false, CUSTOM_TABS),
		[...fiveHidden, 'custom:c1'],
	);
	assert.deepEqual(
		setTaskFilterTabVisible([...fiveHidden, 'custom:c1'], 'custom:c1', true, CUSTOM_TABS),
		fiveHidden,
	);
});

test('getTaskFilterCounts：自定义 tab 走 custom matcher，不误入 incomplete 分支', () => {
	const tasks = [
		createTask('Alpha 已完成', {
			status: { key: 'completed', label: '已完成', totalTaskCount: 1, completedTaskCount: 1, summary: '' },
			propertyValues: { tags: 'x' },
		}),
		createTask('Alpha 未完成'),
		createTask('其他'),
	];
	const tagTab = {
		id: 'custom:tags',
		label: '标签x',
		matchMode: 'all',
		conditions: [{ id: 't', fieldType: 'property', operator: 'equals', value: 'x', propertyKey: 'tags' }],
	};
	const counts = getTaskFilterCounts(tasks, TODAY, [...CUSTOM_TABS, tagTab], (task) => ({
		...task.propertyValues,
	}));
	assert.equal(counts.all, 3);
	assert.equal(counts.completed, 1);
	assert.equal(counts.incomplete, 2);
	assert.equal(counts['custom:c1'], 2);
	assert.equal(counts['custom:c2'], 1);
	assert.equal(counts['custom:tags'], 1);
});

test('resolveActiveTaskFilterTab 对自定义激活项与删除回退', () => {
	const visible = resolveVisibleTaskFilterTabs(['core'], CUSTOM_TABS);
	assert.equal(resolveActiveTaskFilterTab('custom:c1', visible), 'custom:c1');
	assert.equal(resolveActiveTaskFilterTab('custom:deleted', visible), 'today');
});
