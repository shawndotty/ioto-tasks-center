import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// task-entry-deliverable 经 task-entry-template 顶层 import { moment } from 'obsidian'，故配桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	extractTaskDeliverables,
	parseDeliverableVariableIndex,
	resolveDeliverableBindings,
	templateUsesDeliverable,
	templateUsesNumberedDeliverables,
	toDeliverableLinkValue,
} = await jiti.import('../src/tasks-center/task-entry-deliverable.ts');
const {
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	renderEntryTemplate,
} = await jiti.import('../src/tasks-center/task-entry-template.ts');

const ctx = (overrides = {}) => ({
	now: new Date(2026, 9, 6, 8, 5),
	project: '',
	subject: '',
	...overrides,
});

/* ------------------------- 交付物抽取 ------------------------- */

test('extractTaskDeliverables：单个交付物', () => {
	assert.deepEqual(
		extractTaskDeliverables('- [ ] 根据 @[[Research-A]] 写报告'),
		['@[[Research-A]]'],
	);
});

test('extractTaskDeliverables：多个交付物按出现顺序', () => {
	assert.deepEqual(
		extractTaskDeliverables('- [ ] 对比 @[[B]] 与 @[[A]] 再 @[[C]]'),
		['@[[B]]', '@[[A]]', '@[[C]]'],
	);
});

test('extractTaskDeliverables：重复交付物只保留首次出现', () => {
	assert.deepEqual(
		extractTaskDeliverables('- [ ] 把 @[[A]] 和 @[[A]] 合并'),
		['@[[A]]'],
	);
});

test('extractTaskDeliverables：别名与锚点原样保留', () => {
	assert.deepEqual(
		extractTaskDeliverables('- [ ] 看 @[[A|别名]] 与 @[[B#章节]]'),
		['@[[A|别名]]', '@[[B#章节]]'],
	);
	assert.equal(toDeliverableLinkValue('@[[A|别名]]'), '[[A|别名]]');
});

test('extractTaskDeliverables：普通 wikilink 不算交付物', () => {
	assert.deepEqual(extractTaskDeliverables('- [ ] 参考 [[参考资料]]'), []);
});

test('extractTaskDeliverables：无交付物返回空数组', () => {
	assert.deepEqual(extractTaskDeliverables('- [ ] 普通任务'), []);
});

test('extractTaskDeliverables：续行里的 @[[…]] 不算交付物', () => {
	assert.deepEqual(extractTaskDeliverables('  @[[X]] 续行里的标记'), []);
	assert.deepEqual(
		extractTaskDeliverables('      缩进续行 @[[X]]'),
		[],
	);
});

test('extractTaskDeliverables：只取任务行 body，控制项里的链接不算', () => {
	assert.deepEqual(
		extractTaskDeliverables('- [ ] 任务 @[[A]] #ioto/pin'),
		['@[[A]]'],
	);
	assert.deepEqual(
		extractTaskDeliverables('- [ ] @[[A]] depends：[[依赖]]'),
		['@[[A]]'],
	);
});

/* ------------------------- 值转换 ------------------------- */

test('toDeliverableLinkValue：只去掉前导 @', () => {
	assert.equal(toDeliverableLinkValue('@[[A]]'), '[[A]]');
	assert.equal(toDeliverableLinkValue('@[[A|别名]]'), '[[A|别名]]');
	assert.equal(toDeliverableLinkValue('@[[A#锚点]]'), '[[A#锚点]]');
	assert.equal(toDeliverableLinkValue('[[A]]'), '[[A]]');
});

/* ------------------------- 模板判定 ------------------------- */

test('templateUsesDeliverable：显式使用 {{deliverable}}', () => {
	assert.equal(
		templateUsesDeliverable('- [ ] 把 {{deliverable}} 拆分入库'),
		true,
	);
	assert.equal(
		templateUsesDeliverable('- [ ] 把 {{deliverable}} 入库 {{额外要求}}'),
		true,
	);
});

test('templateUsesDeliverable：带默认值的 {{deliverable:…}} 也算使用', () => {
	assert.equal(
		templateUsesDeliverable('- [ ] 把 {{deliverable:[[A]]}} 拆分入库'),
		true,
	);
});

test('templateUsesDeliverable：转义 \\{{deliverable}} 不算使用', () => {
	assert.equal(
		templateUsesDeliverable('- [ ] 字面量 \\{{deliverable}}'),
		false,
	);
});

test('templateUsesDeliverable：不含该变量返回 false', () => {
	assert.equal(
		templateUsesDeliverable('- [ ] 把 {{cursor}} 拆分入库'),
		false,
	);
	assert.equal(templateUsesDeliverable('- [ ] 普通条目'), false);
});

test('变量名常量为 deliverable', () => {
	assert.equal(ENTRY_TEMPLATE_DELIVERABLE_VARIABLE, 'deliverable');
});

/* ------------------------- 编号变量判定 ------------------------- */

test('parseDeliverableVariableIndex：合法编号与裸 deliverable', () => {
	assert.equal(parseDeliverableVariableIndex('deliverable'), 1);
	assert.equal(parseDeliverableVariableIndex('deliverable1'), 1);
	assert.equal(parseDeliverableVariableIndex('deliverable2'), 2);
	assert.equal(parseDeliverableVariableIndex('deliverable10'), 10);
});

test('parseDeliverableVariableIndex：非法编号返回 null', () => {
	assert.equal(parseDeliverableVariableIndex('deliverable0'), null);
	assert.equal(parseDeliverableVariableIndex('deliverable01'), null);
	assert.equal(parseDeliverableVariableIndex('Deliverable1'), null);
	assert.equal(parseDeliverableVariableIndex('foo'), null);
});

test('templateUsesNumberedDeliverables：仅合法编号形式才算', () => {
	assert.equal(
		templateUsesNumberedDeliverables('- [ ] 基于 {{deliverable}} 写'),
		false,
	);
	assert.equal(
		templateUsesNumberedDeliverables('- [ ] 基于 {{deliverable2}} 写'),
		true,
	);
	assert.equal(
		templateUsesNumberedDeliverables('- [ ] 字面量 \\{{deliverable1}}'),
		false,
	);
	assert.equal(
		templateUsesNumberedDeliverables('- [ ] 基于 {{deliverable0}} 写'),
		false,
	);
});

test('templateUsesDeliverable：编号形式为 true，转义/非法编号为 false', () => {
	assert.equal(
		templateUsesDeliverable('- [ ] 基于 {{deliverable2:[[默认]]}} 写'),
		true,
	);
	assert.equal(
		templateUsesDeliverable('- [ ] 字面量 \\{{deliverable1}}'),
		false,
	);
	assert.equal(
		templateUsesDeliverable('- [ ] 基于 {{deliverable0}} 写'),
		false,
	);
});

/* ------------------------- 按序绑定 ------------------------- */

test('resolveDeliverableBindings：按序映射 deliverable1/2', () => {
	assert.deepEqual(
		resolveDeliverableBindings(
			'- [ ] 基于 {{deliverable1}} 和 {{deliverable2}}',
			['[[A]]', '[[B]]'],
		),
		{
			values: { deliverable1: '[[A]]', deliverable2: '[[B]]' },
			boundNames: ['deliverable1', 'deliverable2'],
		},
	);
});

test('resolveDeliverableBindings：混用 deliverable 与 deliverable2/deliverable1', () => {
	assert.deepEqual(
		resolveDeliverableBindings(
			'- [ ] {{deliverable}} 与 {{deliverable2}}',
			['[[A]]', '[[B]]'],
		),
		{
			values: { deliverable: '[[A]]', deliverable2: '[[B]]' },
			boundNames: ['deliverable', 'deliverable2'],
		},
	);
	assert.deepEqual(
		resolveDeliverableBindings(
			'- [ ] {{deliverable}} 与 {{deliverable1}}',
			['[[A]]', '[[B]]'],
		),
		{
			values: { deliverable: '[[A]]', deliverable1: '[[A]]' },
			boundNames: ['deliverable', 'deliverable1'],
		},
	);
});

test('resolveDeliverableBindings：越界变量不绑定', () => {
	assert.deepEqual(
		resolveDeliverableBindings(
			'- [ ] {{deliverable1}} 与 {{deliverable2}}',
			['[[A]]'],
		),
		{
			values: { deliverable1: '[[A]]' },
			boundNames: ['deliverable1'],
		},
	);
});

test('resolveDeliverableBindings：多余交付物不写入', () => {
	assert.deepEqual(
		resolveDeliverableBindings(
			'- [ ] {{deliverable1}}',
			['[[A]]', '[[B]]', '[[C]]'],
		),
		{
			values: { deliverable1: '[[A]]' },
			boundNames: ['deliverable1'],
		},
	);
});

test('resolveDeliverableBindings：去重后的源顺序映射', () => {
	const tokens = extractTaskDeliverables('- [ ] @[[A]] @[[A]] @[[B]] 合并');
	const values = tokens.map(toDeliverableLinkValue);
	assert.deepEqual(
		resolveDeliverableBindings('{{deliverable1}} {{deliverable2}}', values),
		{
			values: { deliverable1: '[[A]]', deliverable2: '[[B]]' },
			boundNames: ['deliverable1', 'deliverable2'],
		},
	);
});

test('resolveDeliverableBindings：别名/锚点原样保留', () => {
	const tokens = extractTaskDeliverables(
		'- [ ] @[[A|别名]] @[[B#章节]] 合并',
	);
	const values = tokens.map(toDeliverableLinkValue);
	assert.equal(
		resolveDeliverableBindings('{{deliverable1}}', values).values
			.deliverable1,
		'[[A|别名]]',
	);
	assert.equal(
		resolveDeliverableBindings('{{deliverable2}}', values).values
			.deliverable2,
		'[[B#章节]]',
	);
});

/* ------------------------- 渲染集成 ------------------------- */

test('渲染集成：多位置按序渲染', () => {
	const bindings = resolveDeliverableBindings(
		'- [ ] 基于 {{deliverable1}} 和 {{deliverable2}} 写总结',
		['[[A]]', '[[B]]'],
	);
	assert.equal(
		renderEntryTemplate(
			'- [ ] 基于 {{deliverable1}} 和 {{deliverable2}} 写总结',
			bindings.values,
			ctx(),
		),
		'- [ ] 基于 [[A]] 和 [[B]] 写总结',
	);
});

test('渲染集成：位置交换正确', () => {
	const content = '- [ ] 先看 {{deliverable2}}，再补 {{deliverable1}}';
	const bindings = resolveDeliverableBindings(content, ['[[A]]', '[[B]]']);
	assert.equal(
		renderEntryTemplate(content, bindings.values, ctx()),
		'- [ ] 先看 [[B]]，再补 [[A]]',
	);
});

test('渲染集成：越界变量带默认值由渲染层回退默认值', () => {
	const content = '- [ ] {{deliverable1}} / {{deliverable2:[[默认]]}}';
	const bindings = resolveDeliverableBindings(content, ['[[A]]']);
	assert.equal(
		renderEntryTemplate(content, bindings.values, ctx()),
		'- [ ] [[A]] / [[默认]]',
	);
});

test('渲染集成：转义 \\{{deliverable1}} 输出字面量', () => {
	const content = '- [ ] 字面量 \\{{deliverable1}}';
	const bindings = resolveDeliverableBindings(content, ['[[A]]']);
	assert.equal(
		renderEntryTemplate(content, bindings.values, ctx()),
		'- [ ] 字面量 {{deliverable1}}',
	);
});
