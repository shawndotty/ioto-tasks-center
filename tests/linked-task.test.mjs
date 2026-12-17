import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 非任务笔记 ↔ 任务文件绑定纯函数层（[[Plan-20261217-213823]] §4.1）。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	LINKED_TASK_PROPERTY,
	buildLinkedTaskPropertyValue,
	parseLinkedTaskPropertyValue,
	normalizeLinkedTaskSelection,
	isLinkedTaskSelectionEmpty,
} = await jiti.import('../src/tasks-center/linked-task.ts');

test('绑定属性名固定为 ioto-linked-task', () => {
	assert.equal(LINKED_TASK_PROPERTY, 'ioto-linked-task');
});

test('buildLinkedTaskPropertyValue 生成 wikilink 文本并清理空白与重复方括号', () => {
	assert.equal(buildLinkedTaskPropertyValue('任务-2026'), '[[任务-2026]]');
	assert.equal(
		buildLinkedTaskPropertyValue('  [[任务-2026]]  '),
		'[[任务-2026]]',
	);
	assert.equal(buildLinkedTaskPropertyValue('   '), null);
	assert.equal(buildLinkedTaskPropertyValue(''), null);
});

test('parseLinkedTaskPropertyValue 仅接受 [[...]] 形态，并剥离 alias 与 subpath', () => {
	assert.equal(parseLinkedTaskPropertyValue('[[任务-2026]]'), '任务-2026');
	assert.equal(
		parseLinkedTaskPropertyValue(' [[任务-2026|别名]] '),
		'任务-2026',
	);
	assert.equal(
		parseLinkedTaskPropertyValue('[[任务-2026#小节]]'),
		'任务-2026',
	);
	assert.equal(parseLinkedTaskPropertyValue('任务-2026'), null);
	assert.equal(parseLinkedTaskPropertyValue('[[]]'), null);
	assert.equal(parseLinkedTaskPropertyValue(123), null);
	assert.equal(parseLinkedTaskPropertyValue(null), null);
});

test('选区规范化复用 selected-text-subtask 口径', () => {
	assert.equal(
		normalizeLinkedTaskSelection('  阶段一\n\n需要推进  '),
		'阶段一 需要推进',
	);
	assert.equal(isLinkedTaskSelectionEmpty('  \n\t '), true);
	assert.equal(isLinkedTaskSelectionEmpty('有内容'), false);
});
