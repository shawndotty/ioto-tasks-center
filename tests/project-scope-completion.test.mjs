import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });

const {
	applyProjectScopeCompletionEdit,
	getProjectScopeCompletionItems,
	resolveProjectScopeCompletionContext,
	resolveProjectScopeCompletionKey,
	splitProjectScopeLines,
} = await jiti.import('../src/tasks-center/project-scope-completion.ts');

const projects = ['IOTO Task Center', '学习AI', 'AI Lab', '我的 AI 笔记', 'Beta'];

function ctxAt(text, cursor = text.length) {
	return resolveProjectScopeCompletionContext(text, cursor);
}

function labels(context, currentText, available = projects) {
	return getProjectScopeCompletionItems(
		context,
		available,
		currentText,
	).map((item) => item.label);
}

/* ------------------------- 上下文解析 ------------------------- */

test('上下文解析：首行 / 中间行 / 末行', () => {
	const single = 'IOT';
	const first = ctxAt(single, 2);
	assert.deepEqual(first, { query: 'IO', rangeStart: 0, rangeEnd: 3 });

	const text = 'Alpha\nBeta\nGamma';
	const firstLine = ctxAt(text, 3);
	assert.deepEqual(firstLine, { query: 'Alp', rangeStart: 0, rangeEnd: 5 });

	const middle = ctxAt(text, 8);
	assert.deepEqual(middle, { query: 'Be', rangeStart: 6, rangeEnd: 10 });

	const last = ctxAt(text, text.length);
	assert.deepEqual(last, { query: 'Gamma', rangeStart: 11, rangeEnd: 16 });
});

test('上下文解析：光标在行中、行首缩进、空文本、空行、越界', () => {
	const text = 'foo bar\nbaz';
	const mid = ctxAt(text, 3);
	assert.equal(mid.query, 'foo');
	assert.equal(mid.rangeStart, 0);
	assert.equal(mid.rangeEnd, 7);

	const indented = ctxAt('  Al\nnext', 4);
	assert.equal(indented.query, 'Al');
	assert.equal(indented.rangeStart, 0);
	assert.equal(indented.rangeEnd, 4);

	assert.deepEqual(ctxAt('', 0), {
		query: '',
		rangeStart: 0,
		rangeEnd: 0,
	});
	assert.deepEqual(ctxAt('a\n\nb', 2), {
		query: '',
		rangeStart: 2,
		rangeEnd: 2,
	});
	const negative = ctxAt('abc', -5);
	assert.equal(negative.rangeStart, 0);
	assert.equal(negative.rangeEnd, 3);
	assert.equal(negative.query, '');
	const overflow = ctxAt('abc', 99);
	assert.equal(overflow.rangeStart, 0);
	assert.equal(overflow.rangeEnd, 3);
	assert.equal(overflow.query, 'abc');
});

/* ------------------------- 候选生成 ------------------------- */

test('候选：空查询列出全部项目并保持原序', () => {
	const text = '';
	assert.deepEqual(labels(ctxAt(text), text), projects);
	const blankLine = 'foo\n\nbar';
	assert.deepEqual(labels(ctxAt(blankLine, 4), blankLine), [
		'IOTO Task Center',
		'学习AI',
		'AI Lab',
		'我的 AI 笔记',
		'Beta',
	]);
});

test('候选：前缀优先于子串，组内保持原序，大小写不敏感', () => {
	const text = 'ai';
	assert.deepEqual(labels(ctxAt(text), text), [
		'AI Lab',
		'学习AI',
		'我的 AI 笔记',
	]);

	const upper = 'Ai';
	assert.deepEqual(labels(ctxAt(upper), upper), [
		'AI Lab',
		'学习AI',
		'我的 AI 笔记',
	]);
	assert.deepEqual(labels(ctxAt('beta'), 'beta'), ['Beta']);
});

test('候选：中文项目名子串匹配', () => {
	const text = 'AI';
	assert.deepEqual(labels(ctxAt(text), text, ['学习AI', 'AI Lab']), [
		'AI Lab',
		'学习AI',
	]);
	const text2 = '笔记';
	assert.deepEqual(labels(ctxAt(text2), text2), ['我的 AI 笔记']);
});

test('候选：前缀与子串混排', () => {
	const text = 'ce';
	assert.deepEqual(labels(ctxAt(text), text), ['IOTO Task Center']);
	const available = ['X ta', 'ta First', 'Y ta'];
	assert.deepEqual(labels(ctxAt('ta'), 'ta', available), [
		'ta First',
		'X ta',
		'Y ta',
	]);
});

/* ------------------------- 去重规则 ------------------------- */

test('候选：排除其它行已填项目（含前后行）', () => {
	const text = 'Alpha\nBe\nBeta\nGamma';
	const pos = text.indexOf('Be') + 2;
	assert.deepEqual(labels(ctxAt(text, pos), text, ['Alpha', 'Beta', 'Gamma']), []);
	const text2 = 'Alpha\n\nBeta';
	assert.deepEqual(
		labels(ctxAt(text2, text2.indexOf('\n') + 1), text2, [
			'Alpha',
			'Beta',
			'Gamma',
		]),
		['Gamma'],
	);
	assert.deepEqual(
		labels(ctxAt(text2, 0), text2, ['Alpha', 'Beta', 'Gamma']),
		['Alpha', 'Gamma'],
	);
});

test('候选：精确全名后不提供自身，但仍匹配包含该串的其它项目', () => {
	const exact = 'Beta';
	assert.deepEqual(labels(ctxAt(exact), exact), []);
	const prefix = 'foo';
	assert.deepEqual(labels(ctxAt(prefix), prefix, ['foo', 'foo bar']), [
		'foo bar',
	]);
});

test('候选：空候选（全部已选/无匹配/无可用项目）', () => {
	const all = 'IOTO Task Center\n学习AI\nAI Lab\n我的 AI 笔记\nBeta\n';
	assert.deepEqual(labels(ctxAt(all, all.length), all), []);
	const none = 'zzzz';
	assert.deepEqual(labels(ctxAt(none), none), []);
	assert.deepEqual(labels(ctxAt(''), '', []), []);
});

/* ------------------------- 整行替换 ------------------------- */

test('替换：中间行整行替换，保留前后行并落到下一行行首', () => {
	const text = 'A\n  B  \nC';
	const context = ctxAt(text, 4);
	const edit = applyProjectScopeCompletionEdit(text, context, {
		insertText: 'Beta',
	});
	assert.equal(edit.text, 'A\nBeta\nC');
	assert.equal(edit.cursor, 'A\nBeta\n'.length);
	assert.equal(edit.text[edit.cursor], 'C');
});

test('替换：末行补换行并落到新行行首，行中光标仍整行替换', () => {
	const text = 'A\nB';
	const context = ctxAt(text, 2);
	const edit = applyProjectScopeCompletionEdit(text, context, {
		insertText: 'Beta',
	});
	assert.equal(edit.text, 'A\nBeta\n');
	assert.equal(edit.cursor, edit.text.length);

	const single = 'ab';
	const mid = applyProjectScopeCompletionEdit(
		single,
		ctxAt(single, 1),
		{ insertText: 'Gamma' },
	);
	assert.equal(mid.text, 'Gamma\n');
	assert.equal(mid.cursor, mid.text.length);
});

test('替换：其它行首尾空白与换行原样保留', () => {
	const text = '  keep  \nold\n\ttail\t';
	const context = ctxAt(text, '  keep  \n'.length + 1);
	const edit = applyProjectScopeCompletionEdit(text, context, {
		insertText: 'New',
	});
	assert.equal(edit.text, '  keep  \nNew\n\ttail\t');
	assert.equal(
		edit.text.slice(edit.cursor),
		'\ttail\t',
	);
});

/* ------------------------- 按键仲裁 ------------------------- */

test('按键仲裁：浮层关闭时全部放行', () => {
	for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape', 'a']) {
		assert.equal(
			resolveProjectScopeCompletionKey(key, {
				open: false,
				hasItems: true,
			}),
			null,
		);
	}
});

test('按键仲裁：打开但无候选时仅 Escape 关闭', () => {
	assert.equal(
		resolveProjectScopeCompletionKey('Escape', {
			open: true,
			hasItems: false,
		}),
		'close',
	);
	for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'a']) {
		assert.equal(
			resolveProjectScopeCompletionKey(key, {
				open: true,
				hasItems: false,
			}),
			null,
		);
	}
});

test('按键仲裁：打开且有候选', () => {
	const state = { open: true, hasItems: true };
	assert.equal(resolveProjectScopeCompletionKey('ArrowDown', state), 'next');
	assert.equal(resolveProjectScopeCompletionKey('ArrowUp', state), 'prev');
	assert.equal(resolveProjectScopeCompletionKey('Enter', state), 'accept');
	assert.equal(resolveProjectScopeCompletionKey('Tab', state), 'accept');
	assert.equal(resolveProjectScopeCompletionKey('Escape', state), 'close');
	for (const key of ['a', 'Backspace', 'ArrowLeft', ' ', 'Shift']) {
		assert.equal(resolveProjectScopeCompletionKey(key, state), null);
	}
});

/* ------------------------- 切分 ------------------------- */

test('splitProjectScopeLines：trim、去空行、单行、空串', () => {
	assert.deepEqual(splitProjectScopeLines(' a \n\n b\n'), ['a', 'b']);
	assert.deepEqual(splitProjectScopeLines('only'), ['only']);
	assert.deepEqual(splitProjectScopeLines(''), []);
	assert.deepEqual(splitProjectScopeLines(' \n\t\n'), []);
	assert.deepEqual(splitProjectScopeLines('A\r\nB').length, 2);
});
