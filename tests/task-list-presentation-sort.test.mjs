import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import moment from 'moment';

moment.locale('en');
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	buildTaskPresentationSections,
	sortTasksForPresentation,
} = await jiti.import('../src/views/task-list-presentation.ts');

function createTask(title, options = {}) {
	return {
		name: `${title}.md`,
		basename: options.basename ?? title,
		title,
		path: `3-任务/项目A/${title}.md`,
		mtime: options.mtime ?? 0,
		ctime: options.ctime ?? 0,
		size: 0,
		priority: options.priority,
		status: options.status ?? {
			key: 'todo',
			label: 'To do',
			totalTaskCount: 0,
			completedTaskCount: 0,
			summary: '',
		},
		upTaskTitles: [],
		propertyValues: options.propertyValues ?? {},
	};
}

function titles(tasks) {
	return tasks.map((task) => task.title);
}

test('E1/E2：有属性值的任务在前，方向 asc / desc 只翻转有值组，无值组恒在最后', () => {
	const tasks = [
		createTask('C无属性', { basename: 'A_最早' }),
		createTask('A早日期', { propertyValues: { Due: '2026-12-01' } }),
		createTask('B晚日期', { propertyValues: { Due: '2026-12-03' } }),
	];
	const base = { sortMode: 'name-asc', customProperty: 'Due' };

	assert.deepEqual(
		titles(sortTasksForPresentation(tasks, { ...base, customDirection: 'asc' })),
		['A早日期', 'B晚日期', 'C无属性'],
	);
	assert.deepEqual(
		titles(sortTasksForPresentation(tasks, { ...base, customDirection: 'desc' })),
		['B晚日期', 'A早日期', 'C无属性'],
	);
});

test('E3：数值属性按数值排序而不是字典序', () => {
	const tasks = [
		createTask('A', { propertyValues: { Score: '10' } }),
		createTask('B', { propertyValues: { Score: '9' } }),
		createTask('C', { propertyValues: { Score: '2' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: 'Score',
				customDirection: 'asc',
			}),
		),
		['C', 'B', 'A'],
	);
});

test('E4/E5：0 与 false 是合法值，不算缺失', () => {
	const zeroTasks = [
		createTask('B无值'),
		createTask('A零值', { propertyValues: { Score: '0' } }),
	];
	assert.deepEqual(
		titles(
			sortTasksForPresentation(zeroTasks, {
				sortMode: 'name-asc',
				customProperty: 'Score',
			}),
		),
		['A零值', 'B无值'],
	);

	const flagTasks = [
		createTask('B无值'),
		createTask('A假值', { propertyValues: { Flag: 'false' } }),
	];
	assert.deepEqual(
		titles(
			sortTasksForPresentation(flagTasks, {
				sortMode: 'name-asc',
				customProperty: 'Flag',
			}),
		),
		['A假值', 'B无值'],
	);

	const boolTasks = [
		createTask('真', { propertyValues: { Flag: 'true' } }),
		createTask('假', { propertyValues: { Flag: 'false' } }),
	];
	assert.deepEqual(
		titles(
			sortTasksForPresentation(boolTasks, {
				sortMode: 'name-asc',
				customProperty: 'Flag',
				customDirection: 'asc',
			}),
		),
		['假', '真'],
	);
});

test('E6：Priority 属性按数值 desc 排序', () => {
	const tasks = [
		createTask('A', { propertyValues: { Priority: '1' } }),
		createTask('B', { propertyValues: { Priority: '2' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: 'Priority',
				customDirection: 'desc',
			}),
		),
		['B', 'A'],
	);
});

test('E7：属性值相同时回退到基础排序（含名称兜底）', () => {
	const tasks = [
		createTask('B', { basename: 'B', ctime: 10, propertyValues: { Due: '2026-12-01' } }),
		createTask('A', { basename: 'A', ctime: 20, propertyValues: { Due: '2026-12-01' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'created-desc',
				customProperty: 'Due',
			}),
		),
		['A', 'B'],
	);
});

test('E8：所有任务都无该属性时，与关闭自定义排序逐项一致（8 种基础排序）', () => {
	const tasks = [
		createTask('Beta', { basename: 'Beta', ctime: 20, mtime: 30, priority: 1 }),
		createTask('Alpha', { basename: 'Alpha', ctime: 10, mtime: 40, priority: 3 }),
		createTask('Gamma', { basename: 'Gamma', ctime: 30, mtime: 20 }),
	];
	const modes = [
		'created-desc',
		'created-asc',
		'updated-desc',
		'updated-asc',
		'name-asc',
		'name-desc',
		'priority-desc',
		'priority-asc',
	];

	for (const sortMode of modes) {
		const baseline = titles(sortTasksForPresentation(tasks, sortMode));
		assert.deepEqual(
			titles(
				sortTasksForPresentation(tasks, {
					sortMode,
					customProperty: 'Due',
					customDirection: 'asc',
				}),
			),
			baseline,
			`sortMode=${sortMode}`,
		);
		assert.deepEqual(
			titles(sortTasksForPresentation(tasks, { sortMode, customProperty: '' })),
			baseline,
			`empty property sortMode=${sortMode}`,
		);
	}
});

test('E9：属性名 trim 后精确匹配（大小写敏感）', () => {
	const tasks = [
		createTask('小写键', { propertyValues: { due: '2026-01-01' } }),
		createTask('标准键', { propertyValues: { Due: '2026-02-01' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: ' Due ',
			}),
		),
		['标准键', '小写键'],
	);
});

test('E10：空串 / 纯空白属性值视为无值；列表 / 嵌套对象（无标量表项）不报错', () => {
	const tasks = [
		createTask('空串', { propertyValues: { Due: '' } }),
		createTask('空白', { propertyValues: { Due: '   ' } }),
		createTask('有值', { propertyValues: { Due: '2026-01-01' } }),
		createTask('列表属性', { propertyValues: { Project: 'ignored-by-parser' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: 'Due',
			}),
		),
		['有值', '空白', '空串', '列表属性'],
	);
});

test('E11：分组模式下分组区段与顺序不变，仅组内应用自定义排序', () => {
	const makeTasks = () => [
		createTask('待办晚', {
			status: { key: 'todo', label: 'To do', totalTaskCount: 0, completedTaskCount: 0, summary: '' },
			propertyValues: { Due: '2026-12-09' },
		}),
		createTask('待办早', {
			status: { key: 'todo', label: 'To do', totalTaskCount: 0, completedTaskCount: 0, summary: '' },
			propertyValues: { Due: '2026-12-01' },
		}),
		createTask('已完成晚', {
			status: { key: 'completed', label: 'Completed', totalTaskCount: 1, completedTaskCount: 1, summary: '' },
			propertyValues: { Due: '2026-12-08' },
		}),
		createTask('已完成早', {
			status: { key: 'completed', label: 'Completed', totalTaskCount: 1, completedTaskCount: 1, summary: '' },
			propertyValues: { Due: '2026-12-02' },
		}),
	];

	const baseline = buildTaskPresentationSections(makeTasks(), {
		sortMode: 'name-asc',
		groupMode: 'status',
	});
	const custom = buildTaskPresentationSections(makeTasks(), {
		sortMode: 'name-asc',
		groupMode: 'status',
		customProperty: 'Due',
		customDirection: 'asc',
	});

	assert.deepEqual(
		custom.map((section) => section.key),
		baseline.map((section) => section.key),
	);
	assert.deepEqual(
		titles(custom.find((section) => section.key === 'todo').tasks),
		['待办早', '待办晚'],
	);
	assert.deepEqual(
		titles(custom.find((section) => section.key === 'completed').tasks),
		['已完成早', '已完成晚'],
	);
});

test('E16：priority-desc 基础排序与自定义属性互不干扰', () => {
	const tasks = [
		createTask('有值P3', { propertyValues: { Due: '2026-12-02' }, priority: 3 }),
		createTask('有值P1', { propertyValues: { Due: '2026-12-01' }, priority: 1 }),
		createTask('无值P1', { priority: 1 }),
		createTask('无值P3', { priority: 3 }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'priority-desc',
				customProperty: 'Due',
				customDirection: 'asc',
			}),
		),
		['有值P1', '有值P3', '无值P1', '无值P3'],
	);

	const baseline = titles(sortTasksForPresentation(tasks, 'priority-desc'));
	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'priority-desc',
				customProperty: 'NotExist',
			}),
		),
		baseline,
	);
});

test('属性名含中文 / 括号 / 加号等元字符也能正常命中，不依赖正则拼接', () => {
	const tasks = [
		createTask('A', { propertyValues: { 'Due(日)': '2026-02-01', 'A+B': '2' } }),
		createTask('B', { propertyValues: { 'Due(日)': '2026-01-01', 'A+B': '10' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: 'Due(日)',
				customDirection: 'asc',
			}),
		),
		['B', 'A'],
	);
	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: 'A+B',
				customDirection: 'asc',
			}),
		),
		['A', 'B'],
	);
});

test('空数组 / 单元素输入不抛错', () => {
	assert.deepEqual(sortTasksForPresentation([], { sortMode: 'name-asc', customProperty: 'Due' }), []);
	const single = createTask('唯一');
	assert.deepEqual(
		titles(sortTasksForPresentation([single], { sortMode: 'name-asc', customProperty: 'Due' })),
		['唯一'],
	);
});

test('混合类型属性值按 kind 分档（number < boolean < string），结果稳定', () => {
	const tasks = [
		createTask('文本', { propertyValues: { Mixed: 'abc' } }),
		createTask('布尔', { propertyValues: { Mixed: 'true' } }),
		createTask('数值', { propertyValues: { Mixed: '5' } }),
		createTask('文本2', { propertyValues: { Mixed: 'app' } }),
	];

	assert.deepEqual(
		titles(
			sortTasksForPresentation(tasks, {
				sortMode: 'name-asc',
				customProperty: 'Mixed',
				customDirection: 'asc',
			}),
		),
		['数值', '布尔', '文本', '文本2'],
	);
});
