import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	compileCustomTaskFilter,
	createCustomTaskFilterId,
	filterCustomTaskFilterTabsForProject,
	getAllowedCustomFilterOperators,
	isCustomTaskFilterTabId,
	matchesCustomTaskFilter,
	normalizeCustomTaskFilterTabs,
} = await jiti.import('../src/views/task-custom-filter.ts');

function createTask(title, options = {}) {
	return {
		name: `${title}.md`,
		basename: title,
		title,
		path: `3-任务/项目A/${title}.md`,
		mtime: 0,
		ctime: 0,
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

function makeConfig(conditions, overrides = {}) {
	return {
		id: 'custom:test',
		label: '测试标签',
		matchMode: 'all',
		conditions: conditions.map((c, index) => ({
			id: `c-${index}`,
			operator: 'contains',
			value: '',
			...c,
		})),
		...overrides,
	};
}

function cond(fieldType, operator, value, extra = {}) {
	return { id: `c-${Math.random()}`, fieldType, operator, value, ...extra };
}

test('id 守卫与生成器', () => {
	assert.equal(isCustomTaskFilterTabId('custom:a'), true);
	assert.equal(isCustomTaskFilterTabId('custom:'), false);
	assert.equal(isCustomTaskFilterTabId('core'), false);
	assert.equal(isCustomTaskFilterTabId(123), false);
	const generated = createCustomTaskFilterId();
	assert.equal(isCustomTaskFilterTabId(generated), true);
	assert.notEqual(createCustomTaskFilterId(), generated);
});

test('getAllowedCustomFilterOperators 与各字段矩阵一致', () => {
	assert.deepEqual(getAllowedCustomFilterOperators('title'), [
		'contains',
		'notContains',
		'equals',
		'notEquals',
	]);
	assert.deepEqual(getAllowedCustomFilterOperators('content'), [
		'contains',
		'notContains',
	]);
	assert.deepEqual(getAllowedCustomFilterOperators('starred'), ['equals']);
	assert.equal(getAllowedCustomFilterOperators('property').length, 6);
});

test('normalize：非数组与非对象条目容错', () => {
	assert.deepEqual(normalizeCustomTaskFilterTabs(null), []);
	assert.deepEqual(normalizeCustomTaskFilterTabs('x'), []);
	assert.deepEqual(normalizeCustomTaskFilterTabs([null, 42, 'str']), []);
});

test('normalize：坏 id、重复 id 保留首个、空 label 丢弃、超长截断', () => {
	const longLabel = '一二三四五六七八九十一二三四五六七八九十一二三四五';
	const result = normalizeCustomTaskFilterTabs([
		{ id: 'bad', label: '坏id', conditions: [cond('title', 'contains', 'a')] },
		{ id: 'custom:dup', label: '  首个  ', conditions: [cond('title', 'contains', 'a')] },
		{ id: 'custom:dup', label: '第二个', conditions: [cond('title', 'contains', 'b')] },
		{ id: 'custom:empty', label: '   ', conditions: [cond('title', 'contains', 'a')] },
		{ id: 'custom:long', label: longLabel, conditions: [cond('title', 'contains', 'a')] },
	]);
	assert.equal(result.length, 2);
	assert.equal(result[0].label, '首个');
	assert.equal(result[1].label, longLabel.slice(0, 20));
});

test('normalize：matchMode 回退、非法操作符/缺 key/空值/非法枚举值剔除', () => {
	const result = normalizeCustomTaskFilterTabs([
		{
			id: 'custom:ops',
			label: '操作符',
			matchMode: 'weird',
			conditions: [
				cond('content', 'equals', 'x'),
				cond('property', 'exists', 'ignored', { propertyKey: '  ' }),
				cond('property', 'exists', 'anything', { propertyKey: ' Project ' }),
				cond('title', 'contains', '   '),
				cond('title', 'contains', 123),
				cond('status', 'equals', 'done'),
				cond('status', 'equals', 'completed'),
				cond('starred', 'equals', 'maybe'),
				cond('starred', 'equals', 'TRUE'),
				cond('priority', 'equals', 'abc'),
				cond('priority', 'equals', '2.5'),
			],
		},
		{
			id: 'custom:drop',
			label: '全非法',
			conditions: [cond('title', 'exists', '')],
		},
	]);
	assert.equal(result.length, 1);
	assert.equal(result[0].matchMode, 'all');
	const ops = result[0].conditions.map((c) => [c.fieldType, c.operator, c.value, c.propertyKey]);
	assert.deepEqual(ops, [
		['property', 'exists', '', 'Project'],
		['title', 'contains', '123', undefined],
		['status', 'equals', 'completed', undefined],
		['starred', 'equals', 'true', undefined],
		['priority', 'equals', '2.5', undefined],
	]);
});

test('normalize：condition id 兜底确定性且不 mutate 原对象、剥离多余字段', () => {
	const input = [
		{
			id: 'custom:det',
			label: '确定性',
			matchMode: 'any',
			extra: 'remove-me',
			conditions: [
				{ fieldType: 'title', operator: 'equals', value: 'A', extra: 1 },
				{ id: '', fieldType: 'title', operator: 'contains', value: 'B' },
			],
		},
	];
	const snapshot = JSON.stringify(input);
	const first = normalizeCustomTaskFilterTabs(input);
	const second = normalizeCustomTaskFilterTabs(input);
	assert.deepEqual(first, second);
	assert.equal(first[0].conditions[0].id, 'custom:det:0');
	assert.equal(first[0].conditions[1].id, 'custom:det:1');
	assert.equal('extra' in first[0], false);
	assert.equal('extra' in first[0].conditions[0], false);
	assert.equal(JSON.stringify(input), snapshot);
});

test('空条件配置直接喂 matcher 返回 false（防 every([])）', () => {
	const config = makeConfig([], { conditions: [] });
	assert.equal(matchesCustomTaskFilter(createTask('任意'), config), false);
});

test('标题 4 种操作符 + 默认忽略大小写 + caseSensitive', () => {
	const task = createTask('Alpha Plan');
	const run = (operator, value, caseSensitive) =>
		matchesCustomTaskFilter(task, makeConfig([cond('title', operator, value, { caseSensitive })]));
	assert.equal(run('contains', 'alpha'), true);
	assert.equal(run('contains', 'alpha', true), false);
	assert.equal(run('notContains', 'beta'), true);
	assert.equal(run('notContains', 'ALPHA', false), false);
	assert.equal(run('equals', 'alpha plan'), true);
	assert.equal(run('equals', 'alpha plan', true), false);
	assert.equal(run('notEquals', 'Other'), true);
	assert.equal(run('notEquals', 'Alpha Plan'), false);
});

test('正文剥离 LF / CRLF frontmatter 且不缓存旧对象污染', () => {
	const lfTask = createTask('笔记', { content: '---\nPlan: 计划\n---\n正文只有实现细节' });
	const crlfTask = createTask('CRLF笔记', { content: '---\r\nPlan: 计划\r\n---\r\n包含计划关键词' });
	const plainTask = createTask('无头笔记', { content: '正文含计划' });
	const config = makeConfig([cond('content', 'contains', '计划')]);
	assert.equal(matchesCustomTaskFilter(lfTask, config), false);
	assert.equal(matchesCustomTaskFilter(crlfTask, config), true);
	assert.equal(matchesCustomTaskFilter(plainTask, config), true);
	// 无 frontmatter 但含 --- 水平线不误剥离（开头非完整 frontmatter 块）
	const hrTask = createTask('分隔线', { content: '---\n仅一行' });
	assert.equal(matchesCustomTaskFilter(hrTask, makeConfig([cond('content', 'contains', '仅一行')])), true);
});

test('status / priority / starred 匹配与缺值边界', () => {
	const doing = createTask('A', { status: 'in-progress', priority: 3, starred: true });
	assert.equal(matchesCustomTaskFilter(doing, makeConfig([cond('status', 'equals', 'in-progress')])), true);
	assert.equal(matchesCustomTaskFilter(doing, makeConfig([cond('status', 'notEquals', 'completed')])), true);
	assert.equal(matchesCustomTaskFilter(doing, makeConfig([cond('priority', 'equals', '3')])), true);
	assert.equal(matchesCustomTaskFilter(doing, makeConfig([cond('starred', 'equals', 'TRUE')])), true);

	const noPriority = createTask('B', { status: 'empty' });
	assert.equal(matchesCustomTaskFilter(noPriority, makeConfig([cond('priority', 'equals', '0')])), false);
	assert.equal(matchesCustomTaskFilter(noPriority, makeConfig([cond('priority', 'notEquals', '3')])), false);
});

test('数组属性 contains/equals/否定与缺失/空值/嵌套对象语义', () => {
	const task = createTask('T', {
		propertyValues: { Project: 'Alpha', tags: 'x' },
	});
	const props = {
		Project: ['Alpha', 'Beta'],
		tags: ['x', 'y'],
		emptyStr: '   ',
		emptyArr: [],
		nested: { a: 1 },
		flag: true,
		num: 5,
	};

	const propMatch = (operator, value, key, caseSensitive) =>
		matchesCustomTaskFilter(
			task,
			makeConfig([cond('property', operator, value, { propertyKey: key, caseSensitive })]),
			props,
		);

	assert.equal(propMatch('contains', 'alp', 'Project'), true);
	assert.equal(propMatch('equals', 'Beta', 'Project'), true);
	assert.equal(propMatch('equals', 'Al', 'Project'), false);
	assert.equal(propMatch('notContains', 'Gamma', 'Project'), true);
	assert.equal(propMatch('notContains', 'Alpha', 'Project'), false);
	assert.equal(propMatch('equals', 'y', 'tags'), true);

	// 否定不含缺失属性；缺失时正向也 false；notExists 为 true
	for (const missingKey of ['Missing', 'emptyStr', 'emptyArr', 'nested']) {
		assert.equal(propMatch('contains', 'a', missingKey), false, missingKey);
		assert.equal(propMatch('notContains', 'a', missingKey), false, missingKey);
		assert.equal(propMatch('notEquals', 'a', missingKey), false, missingKey);
		assert.equal(propMatch('equals', 'a', missingKey), false, missingKey);
		assert.equal(propMatch('exists', '', missingKey), false, missingKey);
		assert.equal(propMatch('notExists', '', missingKey), true, missingKey);
	}
	// 嵌套对象不能字符串化为 [object Object] 命中
	assert.equal(propMatch('contains', 'object', 'nested'), false);

	// 属性键大小写敏感
	assert.equal(propMatch('equals', 'Alpha', 'project'), false);
	// 布尔与数字宽松比较
	assert.equal(propMatch('equals', 'true', 'flag'), true);
	assert.equal(propMatch('equals', '5', 'num'), true);
});

test('props 未传时回退 task.propertyValues', () => {
	const task = createTask('T', { propertyValues: { Status: 'draft' } });
	assert.equal(
		matchesCustomTaskFilter(task, makeConfig([cond('property', 'equals', 'draft', { propertyKey: 'Status' })])),
		true,
	);
});

test('all 与 any 组合结果', () => {
	const task = createTask('Alpha', { status: 'todo' });
	const conditions = [
		cond('title', 'contains', 'Alpha'),
		cond('status', 'equals', 'completed'),
	];
	assert.equal(matchesCustomTaskFilter(task, makeConfig(conditions, { matchMode: 'all' })), false);
	assert.equal(matchesCustomTaskFilter(task, makeConfig(conditions, { matchMode: 'any' })), true);
	const compiled = compileCustomTaskFilter(makeConfig(conditions, { matchMode: 'any' }));
	assert.equal(compiled(task), true);
});

test('normalize 保留合法 projectNames：trim、去空、去非字符串、保序去重', () => {
	const [item] = normalizeCustomTaskFilterTabs([
		makeConfig([cond('title', 'contains', 'a')], {
			projectNames: [' 项目A ', '项目B', '项目A', '', 123, null],
		}),
	]);
	assert.deepEqual(item.projectNames, ['项目A', '项目B']);
});

test('normalize 对空或非法 projectNames 省略键，JSON 序列化不含 projectNames', () => {
	for (const value of [[], ['  ', ''], '项目A', null, undefined, 42]) {
		const input =
			value === undefined
				? makeConfig([cond('title', 'contains', 'a')])
				: makeConfig([cond('title', 'contains', 'a')], { projectNames: value });
		const [item] = normalizeCustomTaskFilterTabs([input]);
		assert.ok(!('projectNames' in item), JSON.stringify(value));
		assert.equal(item.projectNames, undefined);
		assert.ok(!JSON.stringify(item).includes('projectNames'));
	}
});

test('normalize 保留未知/已删项目名，不按 vault 目录清洗', () => {
	const [item] = normalizeCustomTaskFilterTabs([
		makeConfig([cond('title', 'contains', 'a')], {
			projectNames: ['已删除项目', '未来同步项目'],
		}),
	]);
	assert.deepEqual(item.projectNames, ['已删除项目', '未来同步项目']);
});

test('无 projectNames 的老配置归一化输出不含 projectNames 键且字段顺序固定', () => {
	const legacy = makeConfig([cond('title', 'contains', 'Alpha')], {
		label: '  主题  ',
		matchMode: 'any',
	});
	const [item] = normalizeCustomTaskFilterTabs([legacy]);
	assert.deepEqual(Object.keys(item), [
		'id',
		'label',
		'matchMode',
		'conditions',
	]);
	assert.equal(item.label, '主题');
	assert.equal(item.matchMode, 'any');
	assert.equal('projectNames' in item, false);
	const [withUndefined] = normalizeCustomTaskFilterTabs([
		{ ...legacy, projectNames: undefined },
	]);
	assert.equal(JSON.stringify(item), JSON.stringify(withUndefined));
});

test('filterCustomTaskFilterTabsForProject 按当前项目过滤通用与专属标签且不修改入参', () => {
	const general = makeConfig([cond('title', 'contains', 'a')], { id: 'custom:g' });
	const onlyA = makeConfig([cond('title', 'contains', 'b')], {
		id: 'custom:a',
		projectNames: ['A'],
	});
	const onlyB = makeConfig([cond('title', 'contains', 'c')], {
		id: 'custom:b',
		projectNames: ['B'],
	});
	const all = [general, onlyA, onlyB];
	const snapshot = JSON.stringify(all);

	assert.deepEqual(
		filterCustomTaskFilterTabsForProject(all, 'A').map((c) => c.id),
		['custom:g', 'custom:a'],
	);
	assert.deepEqual(
		filterCustomTaskFilterTabsForProject(all, 'B').map((c) => c.id),
		['custom:g', 'custom:b'],
	);
	assert.deepEqual(
		filterCustomTaskFilterTabsForProject(all, 'C').map((c) => c.id),
		['custom:g'],
	);
	assert.deepEqual(
		filterCustomTaskFilterTabsForProject(all, null).map((c) => c.id),
		['custom:g'],
	);
	assert.deepEqual(
		filterCustomTaskFilterTabsForProject(all, undefined).map((c) => c.id),
		['custom:g'],
	);
	assert.equal(JSON.stringify(all), snapshot);
});
