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
	toDeliverableLinkValue,
	templateUsesDeliverable,
} = await jiti.import('../src/tasks-center/task-entry-deliverable.ts');
const { ENTRY_TEMPLATE_DELIVERABLE_VARIABLE } = await jiti.import(
	'../src/tasks-center/task-entry-template.ts',
);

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
