import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 批量缩进 / 反缩进纯逻辑单测（[[Plan-20261230-204257]] 步骤 4）。
// 零 obsidian / 零 DOM，jiti 直导源码。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const { buildMultiIndentEdit } = await jiti.import(
	'../src/tasks-center/note-task-multi-indent.ts',
);

const MIXED = [
	'# 任务',
	'- [ ] 零',
	'  - [ ] 一',
	'    - [ ] 二',
].join('\n');

test('1. 混合层级（0 / 1 / 2 级）选中 + delta=+1：各自 +1，相对层级差不变', () => {
	const result = buildMultiIndentEdit(MIXED, [1, 2, 3], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [1, 2, 3]);
	assert.deepEqual(result.edit.nextLines, [
		'  - [ ] 零',
		'    - [ ] 一',
		'      - [ ] 二',
	]);
});

test('2. 混合层级选中 + delta=-1：各自 -1', () => {
	const content = [
		'# 任务',
		'  - [ ] 一',
		'    - [ ] 二',
		'      - [ ] 三',
	].join('\n');
	const result = buildMultiIndentEdit(content, [1, 2, 3], -1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [1, 2, 3]);
	assert.deepEqual(result.edit.nextLines, [
		'- [ ] 一',
		'  - [ ] 二',
		'    - [ ] 三',
	]);
});

test('3. 0 级反缩进保持不动且不计数；2 级同步反缩进', () => {
	const result = buildMultiIndentEdit(MIXED, [1, 3], -1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [3]);
	assert.deepEqual(result.edit.nextLines, [
		'- [ ] 零',
		'  - [ ] 一',
		'  - [ ] 二',
	]);
});

test('4. 8 级再缩进保持不动且不计数；7 级同步缩进到 8 级', () => {
	const content = [
		'                - [ ] 满',
		'              - [ ] 七',
	].join('\n');
	const result = buildMultiIndentEdit(content, [0, 1], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [1]);
	assert.deepEqual(result.edit.nextLines, [
		'                - [ ] 满',
		'                - [ ] 七',
	]);
});

test('5. 分散选中 [6, 1]：窗口内夹空行 / 散文 / 普通列表行逐字节不变', () => {
	const content = [
		'# 任务',
		'- [ ] 甲',
		'',
		'散文',
		'- 普通列表',
		'',
		'- [ ] 乙',
	].join('\n');
	const result = buildMultiIndentEdit(content, [6, 1], 1);

	assert.ok(result);
	assert.equal(result.edit.startLine, 1);
	assert.equal(result.edit.endLine, 6);
	assert.deepEqual(result.changedLines, [1, 6]);
	assert.deepEqual(result.edit.nextLines, [
		'  - [ ] 甲',
		'',
		'散文',
		'- 普通列表',
		'',
		'  - [ ] 乙',
	]);
});

test('6. 目标集合混入非任务行：原样保留，不计入 changedLines', () => {
	const content = ['# 标题', '- [ ] 甲', '正文'].join('\n');
	const result = buildMultiIndentEdit(content, [0, 1, 2], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [1]);
	assert.deepEqual(result.edit.nextLines, ['# 标题', '  - [ ] 甲', '正文']);
});

test('7. 全部目标行都已到边界：changedLines 为空，nextLines 与原行一致', () => {
	const content = ['- [ ] 甲', '- [ ] 乙'].join('\n');
	const result = buildMultiIndentEdit(content, [0, 1], -1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, []);
	assert.deepEqual(result.edit.nextLines, ['- [ ] 甲', '- [ ] 乙']);
});

test('8. CRLF 文件选中两行缩进：行尾 \\r 保留，未选中行字节不变', () => {
	const content = ['- [ ] 甲\r', '散文\r', '  - [ ] 乙\r'].join('\n');
	const result = buildMultiIndentEdit(content, [0, 2], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [0, 2]);
	assert.deepEqual(result.edit.nextLines, [
		'  - [ ] 甲\r',
		'散文\r',
		'    - [ ] 乙\r',
	]);
});

test('9. 重复行号 + 乱序输入：去重排序后处理，changedLines 升序', () => {
	const content = ['# 任务', '- [ ] 甲', '', '- [ ] 乙'].join('\n');
	const result = buildMultiIndentEdit(content, [3, 1, 3], 1);

	assert.ok(result);
	assert.equal(result.edit.startLine, 1);
	assert.equal(result.edit.endLine, 3);
	assert.deepEqual(result.changedLines, [1, 3]);
	assert.deepEqual(result.edit.nextLines, [
		'  - [ ] 甲',
		'',
		'  - [ ] 乙',
	]);
});

test('10. 空行号数组返回 null', () => {
	assert.equal(buildMultiIndentEdit('- [ ] 甲', [], 1), null);
});

test('11. 行号越界返回 null', () => {
	const content = '- [ ] 甲';
	assert.equal(buildMultiIndentEdit(content, [-1, 0], 1), null);
	assert.equal(buildMultiIndentEdit(content, [0, 99], 1), null);
});

test('12. 父子两行同时选中：各自 ±1，相对层级差保持不变', () => {
	const content = ['- [ ] 父', '  - [ ] 子'].join('\n');
	const result = buildMultiIndentEdit(content, [0, 1], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [0, 1]);
	assert.deepEqual(result.edit.nextLines, [
		'  - [ ] 父',
		'    - [ ] 子',
	]);
});

test('13. 只选父行、子行未选中：不级联，子行逐字节不变', () => {
	const content = ['- [ ] 父', '  - [ ] 子'].join('\n');
	const result = buildMultiIndentEdit(content, [0], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [0]);
	assert.equal(result.edit.endLine, 0);
	assert.deepEqual(result.edit.nextLines, ['  - [ ] 父']);
});

test('14. Tab 缩进的任务行：规整为每级 2 空格并计入 changedLines', () => {
	const result = buildMultiIndentEdit('\t- [ ] 甲', [0], 1);

	assert.ok(result);
	assert.deepEqual(result.changedLines, [0]);
	assert.deepEqual(result.edit.nextLines, ['    - [ ] 甲']);
});
