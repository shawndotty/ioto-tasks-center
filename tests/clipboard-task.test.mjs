import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 剪贴板文本纯函数层（[[Plan-20261218-092854]] §4.1 / §六）。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	normalizeClipboardText,
	isClipboardTextEmpty,
	buildTaskLineFromClipboardText,
} = await jiti.import('../src/tasks-center/clipboard-task.ts');

test('normalizeClipboardText：单行仅裁剪首尾空白', () => {
	assert.equal(normalizeClipboardText('  阶段一推进  '), '阶段一推进');
});

test('normalizeClipboardText：多行折叠为空格', () => {
	assert.equal(
		normalizeClipboardText('阶段一\n阶段二\r\n\n阶段三'),
		'阶段一 阶段二 阶段三',
	);
});

test('normalizeClipboardText：压缩连续空白并处理制表符 / 换行混合', () => {
	assert.equal(
		normalizeClipboardText('  a\t\tb \n\t c  '),
		'a b c',
	);
});

test('normalizeClipboardText：空串与纯空白输出空串', () => {
	assert.equal(normalizeClipboardText(''), '');
	assert.equal(normalizeClipboardText('  \n\t  '), '');
});

test('isClipboardTextEmpty：空串 / 纯空白 / 仅换行视为空', () => {
	assert.equal(isClipboardTextEmpty(''), true);
	assert.equal(isClipboardTextEmpty('   '), true);
	assert.equal(isClipboardTextEmpty('\n\t\r\n'), true);
	assert.equal(isClipboardTextEmpty('有内容'), false);
});

test('buildTaskLineFromClipboardText：referenceLine = "- " 输出规范化顶层任务行', () => {
	assert.equal(
		buildTaskLineFromClipboardText('- ', '  第一行\n第二行  '),
		'- [ ] 第一行 第二行',
	);
});

test('buildTaskLineFromClipboardText：沿用参照行列表符号', () => {
	assert.equal(
		buildTaskLineFromClipboardText('* [ ] 旧任务', '内容'),
		'* [ ] 内容',
	);
});

test('buildTaskLineFromClipboardText：已规范化文本不被破坏', () => {
	assert.equal(
		buildTaskLineFromClipboardText('- ', 'a b c'),
		'- [ ] a b c',
	);
});
