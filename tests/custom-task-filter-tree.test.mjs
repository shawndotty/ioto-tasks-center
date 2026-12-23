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
	matchesCustomTaskFilter,
	normalizeCustomTaskFilterTabs,
} = await jiti.import('../src/views/task-custom-filter.ts');
const {
	CUSTOM_FILTER_NORMALIZE_MAX_DEPTH,
	CUSTOM_FILTER_UI_MAX_DEPTH,
	hasCustomFilterPropertyCondition,
	isCustomFilterGroup,
	validateCustomFilterItems,
} = await jiti.import('../src/views/task-custom-filter-normalize.ts');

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

let seq = 0;
function cond(fieldType, operator, value, extra = {}) {
	seq += 1;
	return { id: `c-${seq}`, fieldType, operator, value, ...extra };
}

function group(matchMode, conditions, extra = {}) {
	seq += 1;
	return { id: `g-${seq}`, kind: 'group', matchMode, conditions, ...extra };
}

function makeTab(conditions, overrides = {}) {
	return {
		id: 'custom:tree',
		label: '树形标签',
		matchMode: 'all',
		conditions,
		...overrides,
	};
}

test('深度常量与判别守卫', () => {
	assert.equal(CUSTOM_FILTER_UI_MAX_DEPTH, 3);
	assert.equal(CUSTOM_FILTER_NORMALIZE_MAX_DEPTH, 8);
	assert.equal(isCustomFilterGroup({ kind: 'group' }), true);
	assert.equal(isCustomFilterGroup({ kind: 'leaf' }), false);
	assert.equal(isCustomFilterGroup({ fieldType: 'title' }), false);
	assert.equal(isCustomFilterGroup(null), false);
});

test('扁平兼容与幂等：旧配置结果不变、无 kind、不改输入、不拍平单子项子组', () => {
	const flat = [
		cond('title', 'contains', '  Alpha  ', { extra: 123 }),
		{ fieldType: 'status', operator: 'notEquals', value: 'completed' },
		cond('title', 'contains', '   '),
		cond('property', 'exists', 'ignored', { propertyKey: 'Status' }),
	];
	const tab = makeTab(flat);
	const snapshot = JSON.stringify(tab);
	const once = normalizeCustomTaskFilterTabs([tab]);
	const twice = normalizeCustomTaskFilterTabs(once);

	assert.equal(JSON.stringify(tab), snapshot);
	assert.deepEqual(once, twice);
	assert.deepEqual(once[0].conditions, [
		{ id: flat[0].id, fieldType: 'title', operator: 'contains', value: 'Alpha', caseSensitive: false },
		{ id: 'custom:tree:1', fieldType: 'status', operator: 'notEquals', value: 'completed', caseSensitive: false },
		{ id: flat[3].id, fieldType: 'property', propertyKey: 'Status', operator: 'exists', value: '', caseSensitive: false },
	]);
	for (const c of once[0].conditions) {
		assert.equal('kind' in c, false);
	}

	const nestedSingle = makeTab([group('any', [cond('title', 'contains', 'One')])]);
	const normalizedSingle = normalizeCustomTaskFilterTabs([nestedSingle]);
	assert.equal(isCustomFilterGroup(normalizedSingle[0].conditions[0]), true);
	assert.equal(normalizedSingle[0].conditions.length, 1);
});

test('确定性子组 id 与剥离多余字段', () => {
	const raw = makeTab([
		group('weird-mode', [{ id: '', fieldType: 'title', operator: 'contains', value: ' x ' }], {
			id: '',
			value: 'undefined',
			fieldType: 'title',
			extra: 1,
		}),
		cond('title', 'equals', 'root'),
	]);
	const normalized = normalizeCustomTaskFilterTabs([raw])[0];
	const sub = normalized.conditions[0];
	assert.deepEqual(Object.keys(sub).sort(), ['conditions', 'id', 'kind', 'matchMode']);
	assert.equal(sub.id, 'custom:tree:0');
	assert.equal(sub.matchMode, 'all');
	assert.deepEqual(sub.conditions, [
		{ id: 'custom:tree:0:0', fieldType: 'title', operator: 'contains', value: 'x', caseSensitive: false },
	]);
});

test('三层混合真值表：A AND (B OR (C AND D)) 与 (A OR B) AND (C OR D)', () => {
	const tasks = [];
	for (const a of [true, false]) {
		for (const b of [true, false]) {
			for (const c of [true, false]) {
				for (const d of [true, false]) {
					tasks.push({ a, b, c, d, task: createTask(`t-${a}-${b}-${c}-${d}`, { propertyValues: { a, b, c, d } }) });
				}
			}
		}
	}
	const flagCond = (flag) => ({ fieldType: 'property', propertyKey: flag, operator: 'equals', value: 'true' });

	const tab1 = makeTab([
		flagCond('a'),
		group('any', [
			flagCond('b'),
			group('all', [flagCond('c'), flagCond('d')]),
		]),
	]);
	const norm1 = normalizeCustomTaskFilterTabs([tab1])[0];
	for (const { a, b, c, d, task } of tasks) {
		assert.equal(matchesCustomTaskFilter(task, norm1), a && (b || (c && d)));
	}

	const tab2 = makeTab([
		group('any', [flagCond('a'), flagCond('b')]),
		group('any', [flagCond('c'), flagCond('d')]),
	]);
	const norm2 = normalizeCustomTaskFilterTabs([tab2])[0];
	for (const { a, b, c, d, task } of tasks) {
		assert.equal(matchesCustomTaskFilter(task, norm2), (a || b) && (c || d));
	}

	const switchGroup = group('all', [flagCond('c'), flagCond('d')]);
	const modeTab = normalizeCustomTaskFilterTabs([makeTab([switchGroup])])[0];
	const cdOnly = createTask('only-cd', { propertyValues: { c: true, d: true, a: false } });
	switchGroup.matchMode = 'any';
	const modeTabAny = normalizeCustomTaskFilterTabs([makeTab([switchGroup])])[0];
	const aOnly = createTask('only-c', { propertyValues: { c: true, d: false } });
	assert.equal(matchesCustomTaskFilter(cdOnly, modeTab) && matchesCustomTaskFilter(cdOnly, modeTabAny), true);
	assert.equal(matchesCustomTaskFilter(aOnly, modeTab), false);
	assert.equal(matchesCustomTaskFilter(aOnly, modeTabAny), true);
});

test('递归剪枝与根空丢弃、编译器空组恒 false', () => {
	const partial = makeTab([
		group('all', [cond('title', 'badOp', 'x'), { foo: 1 }]),
		cond('title', 'contains', 'keep'),
	]);
	const normalizedPartial = normalizeCustomTaskFilterTabs([partial]);
	assert.equal(normalizedPartial.length, 1);
	assert.equal(normalizedPartial[0].conditions.length, 1);

	const allPruned = makeTab([
		group('all', [cond('title', 'contains', '')]),
		group('any', [{ invalid: true }]),
	]);
	assert.deepEqual(normalizeCustomTaskFilterTabs([allPruned]), []);

	for (const rootMode of ['all', 'any']) {
		for (const innerMode of ['all', 'any']) {
			const direct = makeTab(
				[{ id: 'g', kind: 'group', matchMode: innerMode, conditions: [] }],
				{ matchMode: rootMode },
			);
			const fn = compileCustomTaskFilter(direct);
			assert.equal(fn(createTask('abc')), false);
		}
	}
	assert.equal(compileCustomTaskFilter(makeTab([], { matchMode: 'all' }))(createTask('x')), false);
});

test('深度守卫：10 层嵌套截断不栈溢出，循环引用不死循环', () => {
	let leafRoot = cond('title', 'contains', 'bottom');
	let node = leafRoot;
	for (let i = 0; i < 10; i += 1) {
		node = { kind: 'group', matchMode: 'all', conditions: [node] };
	}
	const deep = normalizeCustomTaskFilterTabs([makeTab([node])]);
	if (deep.length === 1) {
		assert.ok(JSON.stringify(deep).length < 5000);
	} else {
		assert.deepEqual(deep, []);
	}

	const cyclicGroup = { id: 'cyc', kind: 'group', matchMode: 'all', conditions: [] };
	cyclicGroup.conditions = [cyclicGroup];
	const cyclicNormalized = normalizeCustomTaskFilterTabs([makeTab([cyclicGroup])]);
	assert.ok(Array.isArray(cyclicNormalized));
});

test('hasCustomFilterPropertyCondition 跨层检测', () => {
	const nestedProp = [
		group('all', [
			group('any', [cond('property', 'contains', 'X', { propertyKey: 'Project' })]),
		]),
	];
	assert.equal(hasCustomFilterPropertyCondition(nestedProp), true);
	const noProp = [cond('title', 'contains', 'a'), group('all', [cond('status', 'equals', 'todo')])];
	assert.equal(hasCustomFilterPropertyCondition(noProp), false);
});

test('validateCustomFilterItems 返回错误码', () => {
	assert.equal(validateCustomFilterItems([]), 'conditionsRequired');
	assert.equal(
		validateCustomFilterItems([group('all', [])]),
		'conditionsRequired',
	);
	assert.equal(
		validateCustomFilterItems([group('all', [{ fieldType: 'property', operator: 'equals', value: 'x' }])]),
		'propertyKey',
	);
	assert.equal(
		validateCustomFilterItems([group('all', [group('any', [cond('title', 'contains', '  ')])])]),
		'valueRequired',
	);
	assert.equal(
		validateCustomFilterItems([group('all', [cond('priority', 'equals', 'high')])]),
		'invalidValue',
	);
	assert.equal(
		validateCustomFilterItems([cond('title', 'contains', 'a'), group('any', [cond('property', 'exists', '', { propertyKey: 'k' })])]),
		null,
	);
});

test('嵌套叶子保留 caseSensitive、数组 contains/notContains、exists/notExists 语义', () => {
	const conditions = [
		cond('title', 'contains', 'Alpha', { caseSensitive: true }),
		cond('property', 'contains', 'IOTO', { propertyKey: 'tags' }),
		cond('property', 'notContains', 'Archived', { propertyKey: 'tags' }),
		cond('property', 'exists', '', { propertyKey: 'Owner' }),
		cond('property', 'notExists', '', { propertyKey: 'Due' }),
	];
	const norm = normalizeCustomTaskFilterTabs([makeTab([group('all', conditions)])])[0];
	const hit = createTask('Alpha task', { propertyValues: { tags: ['IOTO', 'Sync'], Owner: 'me' } });
	const caseMiss = createTask('alpha task', { propertyValues: { tags: ['IOTO'], Owner: 'me' } });
	const archived = createTask('Alpha archived', { propertyValues: { tags: ['IOTO', 'Archived'] } });
	const hasOwnerDue = createTask('Alpha owner', { propertyValues: { tags: ['IOTO'], Owner: 'me', Due: '2026' } });
	assert.equal(matchesCustomTaskFilter(hit, norm), true);
	assert.equal(matchesCustomTaskFilter(caseMiss, norm), false);
	assert.equal(matchesCustomTaskFilter(archived, norm), false);
	assert.equal(matchesCustomTaskFilter(hasOwnerDue, norm), false);
});
