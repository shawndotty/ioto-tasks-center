import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 纯函数单测（[[Plan-20261221-214409]] §四 M1）：相对点几何、Section 渲染前缀 →
// 源码偏移、块内行偏移。DOM 适配只测纯几何部分；真机行为靠手动验收。

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	caretOffsetFromPoint,
	mapRenderedPrefixToSource,
	offsetOfLineInSectionBody,
	placeCaretByPoint,
	pointFromEvent,
	pointRelativeToBox,
} = await jiti.import('../src/views/ioto-task/click-caret.ts');

const box = {
	left: 100,
	top: 50,
	clientLeft: 2,
	clientTop: 3,
	paddingLeft: 10,
	paddingTop: 5,
};

test('pointRelativeToBox：按内容盒（含 border + padding）换算相对偏移', () => {
	assert.deepEqual(pointRelativeToBox(box, 120, 70), { dx: 8, dy: 12 });
});

test('pointRelativeToBox：非有限坐标返回 null', () => {
	assert.equal(pointRelativeToBox(box, Number.NaN, 70), null);
	assert.equal(pointRelativeToBox(box, 120, Number.POSITIVE_INFINITY), null);
});

function fakeEl(rect, padding = 0) {
	return {
		clientLeft: 0,
		clientTop: 0,
		ownerDocument: null,
		getBoundingClientRect: () => rect,
		_padding: padding,
	};
}

test('pointFromEvent：返回相对点并合并 extra', () => {
	const el = fakeEl({ left: 10, top: 20 });
	const event = { clientX: 15, clientY: 27 };
	const point = pointFromEvent(el, event, {
		srcStartLine: 3,
		srcEndLine: 5,
		renderedOffset: 2,
		renderedText: '文本',
	});
	assert.deepEqual(point, {
		dx: 5,
		dy: 7,
		srcStartLine: 3,
		srcEndLine: 5,
		renderedOffset: 2,
		renderedText: '文本',
	});
});

test('pointFromEvent：空元素 / 非法坐标返回 null', () => {
	assert.equal(pointFromEvent(null, { clientX: 1, clientY: 1 }), null);
	assert.equal(
		pointFromEvent(fakeEl({ left: 0, top: 0 }), {
			clientX: Number.NaN,
			clientY: 0,
		}),
		null,
	);
});

test('placeCaretByPoint：命中 posAtCoords 时 setCursor 并返回 true', () => {
	let cursor = -1;
	let called = null;
	const cm = {
		posAtCoords: (coords) => {
			called = coords;
			return coords.x === 15 && coords.y === 27 ? 7 : null;
		},
	};
	const handle = {
		getEditorView: () => cm,
		setCursor: (offset) => {
			cursor = offset;
		},
	};
	const hostEl = fakeEl({ left: 10, top: 20 });
	const ok = placeCaretByPoint(handle, hostEl, { dx: 5, dy: 7 });
	assert.equal(ok, true);
	assert.deepEqual(called, { x: 15, y: 27 });
	assert.equal(cursor, 7);
});

test('placeCaretByPoint：无编辑器 / 未命中 / 抛错返回 false 且不设光标', () => {
	let cursor = -1;
	const handle = {
		getEditorView: () => null,
		setCursor: (offset) => {
			cursor = offset;
		},
	};
	const hostEl = fakeEl({ left: 10, top: 20 });
	assert.equal(placeCaretByPoint(handle, hostEl, { dx: 5, dy: 7 }), false);
	assert.equal(
		placeCaretByPoint(
			{
				getEditorView: () => ({ posAtCoords: () => null }),
				setCursor: (offset) => {
					cursor = offset;
				},
			},
			hostEl,
			{ dx: 5, dy: 7 },
		),
		false,
	);
	assert.equal(
		placeCaretByPoint(
			{
				getEditorView: () => ({
					posAtCoords: () => {
						throw new Error('boom');
					},
				}),
				setCursor: (offset) => {
					cursor = offset;
				},
			},
			hostEl,
			{ dx: 5, dy: 7 },
		),
		false,
	);
	assert.equal(cursor, -1);
});

test('caretOffsetFromPoint：无文档 / 无 API 时返回 null', () => {
	assert.equal(caretOffsetFromPoint(1, 1, null), null);
	assert.equal(caretOffsetFromPoint(1, 1, {}), null);
});

test('caretOffsetFromPoint：优先 caretRangeFromPoint，其次 caretPositionFromPoint', () => {
	const node = {};
	const docA = {
		caretRangeFromPoint: () => ({ startContainer: node, startOffset: 4 }),
	};
	assert.deepEqual(caretOffsetFromPoint(1, 1, docA), { node, offset: 4 });

	const docB = {
		caretPositionFromPoint: () => ({ offsetNode: node, offset: 2 }),
	};
	assert.deepEqual(caretOffsetFromPoint(1, 1, docB), { node, offset: 2 });
});

test('mapRenderedPrefixToSource：纯文本 / 零偏移 / 越界', () => {
	assert.equal(mapRenderedPrefixToSource('hello world', 'hello world', 0), 0);
	assert.equal(mapRenderedPrefixToSource('hello world', 'hello world', 5), 5);
	assert.equal(
		mapRenderedPrefixToSource('hello world', 'hello world', 11),
		11,
	);
	assert.equal(
		mapRenderedPrefixToSource('hello world', 'hello world', 12),
		null,
	);
	assert.equal(mapRenderedPrefixToSource('abc', 'abc', -1), null);
	assert.equal(mapRenderedPrefixToSource('abc', 'abc', 1.5), null);
});

test('mapRenderedPrefixToSource：文本不一致返回 null', () => {
	assert.equal(mapRenderedPrefixToSource('abc', 'xyz', 1), null);
});

test('mapRenderedPrefixToSource：ATX 标题跳过 # 前缀', () => {
	assert.equal(mapRenderedPrefixToSource('# 标题', '标题', 1), 3);
	assert.equal(mapRenderedPrefixToSource('# 标题', '标题', 2), 4);
});

test('mapRenderedPrefixToSource：列表与任务框标记不可见', () => {
	const source = '- 项一\n- 项二';
	const rendered = '项一项二';
	assert.equal(mapRenderedPrefixToSource(source, rendered, 2), 4);
	assert.equal(mapRenderedPrefixToSource(source, rendered, 3), 8);
	assert.equal(
		mapRenderedPrefixToSource('- [ ] 任务', '任务', 1),
		7,
	);
	assert.equal(
		mapRenderedPrefixToSource('1. 第一\n2. 第二', '第一第二', 3),
		10,
	);
});

test('mapRenderedPrefixToSource：强调 / 行内代码 / 引用 / 转义', () => {
	assert.equal(mapRenderedPrefixToSource('**粗**体', '粗体', 1), 3);
	assert.equal(mapRenderedPrefixToSource('这是*斜*体', '这是斜体', 3), 4);
	assert.equal(mapRenderedPrefixToSource('`code` 文本', 'code 文本', 4), 5);
	assert.equal(mapRenderedPrefixToSource('`code` 文本', 'code 文本', 5), 7);
	assert.equal(mapRenderedPrefixToSource('> 引用', '引用', 2), 4);
	assert.equal(
		mapRenderedPrefixToSource('\\*literal\\*', '*literal*', 1),
		2,
	);
	assert.equal(
		mapRenderedPrefixToSource('~~删除~~线', '删除线', 2),
		4,
	);
});

test('mapRenderedPrefixToSource：多行段落（无 / 有换行）', () => {
	assert.equal(
		mapRenderedPrefixToSource('第一行\n第二行', '第一行第二行', 4),
		5,
	);
	assert.equal(
		mapRenderedPrefixToSource('第一行\n第二行', '第一行\n第二行', 4),
		4,
	);
});

test('mapRenderedPrefixToSource：行尾空白 / 硬换行标记不可见', () => {
	assert.equal(mapRenderedPrefixToSource('ab   ', 'ab', 2), 2);
	assert.equal(mapRenderedPrefixToSource('ab\\\nc', 'abc', 2), 2);
});

test('mapRenderedPrefixToSource：复杂结构（表格 / callout / 嵌入 / 链接 / HTML / 代码围栏）返回 null', () => {
	assert.equal(
		mapRenderedPrefixToSource('| a | b |\n| - | - |', 'ab', 1),
		null,
	);
	assert.equal(mapRenderedPrefixToSource('> [!note] 标题', '标题', 1), null);
	assert.equal(mapRenderedPrefixToSource('![[嵌入]]', '嵌入', 1), null);
	assert.equal(
		mapRenderedPrefixToSource('[文字](https://example.com)', '文字', 1),
		null,
	);
	assert.equal(mapRenderedPrefixToSource('[[笔记]]', '笔记', 1), null);
	assert.equal(mapRenderedPrefixToSource('<span>hi</span>', 'hi', 1), null);
	assert.equal(
		mapRenderedPrefixToSource('```js\ncode\n```', 'code', 1),
		null,
	);
});

test('mapRenderedPrefixToSource：点击处之后的复杂结构不影响结果', () => {
	assert.equal(
		mapRenderedPrefixToSource('前缀 [链接](https://example.com)', '前缀 链接', 1),
		1,
	);
});

test('offsetOfLineInSectionBody：按节正文行号求起始偏移', () => {
	const body = 'a\nbb\nccc';
	assert.equal(offsetOfLineInSectionBody(body, 0, 1), 0);
	assert.equal(offsetOfLineInSectionBody(body, 0, 2), 2);
	assert.equal(offsetOfLineInSectionBody(body, 0, 3), 5);
	assert.equal(offsetOfLineInSectionBody(body, 0, 4), null);
	assert.equal(offsetOfLineInSectionBody(body, 0, 0), null);
	assert.equal(offsetOfLineInSectionBody('', 0, 1), 0);
});
