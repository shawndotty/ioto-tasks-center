import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 纯函数单测（[[Plan-20261221-214409]] §四 M1）：相对点几何、Section 渲染前缀 →
// 源码偏移、块内行偏移。DOM 适配只测纯几何部分；真机行为靠手动验收。

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	applyCaretPoint,
	blockTopFromRect,
	captureClickCaret,
	CARET_BLOCK_SELECTOR,
	caretAlignTargetTop,
	caretOffsetFromPoint,
	computeBlockAlignDelta,
	nearestCaretBlock,
	lineStartFallbackOffset,
	mapRenderedPrefixToSource,
	offsetOfLineInSectionBody,
	placeCaretByPoint,
	pointFromEvent,
	pointRelativeToBox,
	renderedPrefixFromTree,
	renderedPrefixOffset,
	renderedTextFromTree,
	resolveCaretOffsetInSource,
	snapshotRenderedText,
	wordAnchorSourceOffset,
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


// ---------------------------------------------------------------------------
// [[Plan-20261221-220922]] §3.2：快照 / 前缀同源 / 映射增强 / 回退 / 捕获应用
// ---------------------------------------------------------------------------

function textNode(text) {
	return { nodeType: 3, textContent: text };
}

function elNode(tag, children = []) {
	return { nodeType: 1, tagName: tag, childNodes: children };
}

function treeContains(root, target) {
	if (root === target) {
		return true;
	}
	const children = root?.childNodes ?? [];
	for (let i = 0; i < children.length; i += 1) {
		if (children[i] && treeContains(children[i], target)) {
			return true;
		}
	}
	return false;
}

test('renderedTextFromTree：段落 / <br> / 块边界 / 嵌套行内 / 首尾不补换行', () => {
	assert.equal(
		renderedTextFromTree(elNode('DIV', [elNode('P', [textNode('a')]), elNode('P', [textNode('b')])])),
		'a\nb',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('P', [textNode('a'), elNode('BR'), textNode('b')]),
		),
		'a\nb',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('P', [elNode('STRONG', [textNode('粗')]), textNode('体')]),
		),
		'粗体',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('P', [
				elNode('CODE', [textNode('code')]),
				textNode(' 文本'),
			]),
		),
		'code 文本',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('DIV', [
				elNode('P', [textNode('a')]),
				elNode('P', []),
				elNode('P', [textNode('b')]),
			]),
		),
		'a\nb',
	);
	assert.equal(renderedTextFromTree(elNode('P', [textNode('a')])), 'a');
	assert.equal(
		renderedTextFromTree(
			elNode('UL', [elNode('LI', [textNode('项一')]), elNode('LI', [textNode('项二')])]),
		),
		'项一\n项二',
	);
});

test('renderedPrefixFromTree：前缀与快照同源（文本节点 / 元素节点 / 未命中）', () => {
	const t1 = textNode('ab');
	const t2 = textNode('cd');
	const root = elNode('DIV', [elNode('P', [t1]), elNode('P', [t2])]);
	const snap = renderedTextFromTree(root);
	assert.equal(snap, 'ab\ncd');
	const prefix = renderedPrefixFromTree(root, t2, 1);
	assert.equal(prefix, 4);
	assert.equal(snap.slice(0, prefix), 'ab\nc');
	assert.equal(renderedPrefixFromTree(root, t1, 1), 1);
	assert.equal(renderedPrefixFromTree(root, root, 1), 3);
	assert.equal(renderedPrefixFromTree(root, elNode('SPAN', []), 0), null);
});

test('snapshotRenderedText / renderedPrefixOffset：真实 DOM 薄封装走同一规则', () => {
	const t = textNode('文本');
	const root = elNode('P', [t]);
	assert.equal(snapshotRenderedText(root), '文本');
	assert.equal(renderedPrefixOffset(root, t, 1), 1);
	assert.equal(snapshotRenderedText(null), '');
	assert.equal(renderedPrefixOffset(root, null, 0), null);
});

test('mapRenderedPrefixToSource：高亮 / 注释 / wikilink / 实体 / emoji', () => {
	assert.equal(mapRenderedPrefixToSource('==高亮==后文', '高亮后文', 1), 3);
	assert.equal(mapRenderedPrefixToSource('==高亮==后文', '高亮后文', 2), 4);
	assert.equal(mapRenderedPrefixToSource('==高亮==后文', '高亮后文', 3), 7);
	assert.equal(mapRenderedPrefixToSource('**粗**体', '粗体', 1), 3);
	assert.equal(mapRenderedPrefixToSource('%%注释%%后文', '后文', 1), 7);
	assert.equal(mapRenderedPrefixToSource('前%%注释%%后', '前后', 2), 8);
	assert.equal(mapRenderedPrefixToSource('[[笔记|别名]]后文', '别名后文', 1), 6);
	assert.equal(mapRenderedPrefixToSource('[[笔记|别名]]后文', '别名后文', 2), 7);
	assert.equal(mapRenderedPrefixToSource('[[笔记|别名]]后文', '别名后文', 3), 10);
	assert.equal(mapRenderedPrefixToSource('[[笔记]]后文', '笔记后文', 1), 3);
	assert.equal(mapRenderedPrefixToSource('[[笔记]]后文', '笔记后文', 2), 4);
	assert.equal(mapRenderedPrefixToSource('A &amp; B', 'A & B', 3), 7);
	assert.equal(mapRenderedPrefixToSource('&#65;bc', 'Abc', 1), 5);
	assert.equal(mapRenderedPrefixToSource('&#x41;bc', 'Abc', 1), 6);
	assert.equal(mapRenderedPrefixToSource('&unknown;x', 'x', 1), null);
	assert.equal(mapRenderedPrefixToSource('😀ab', '😀ab', 1), 1);
	assert.equal(mapRenderedPrefixToSource('😀ab', '😀ab', 3), 3);
	assert.equal(mapRenderedPrefixToSource('a = b', 'a = b', 3), 3);
});

test('wordAnchorSourceOffset：唯一命中 / 多次取最后 / 找不到返回 null', () => {
	assert.equal(wordAnchorSourceOffset('前缀 你好 后缀', '前缀 你好 后缀', 5), 5);
	assert.equal(wordAnchorSourceOffset('abc abc', 'abc abc', 5), 5);
	assert.equal(wordAnchorSourceOffset('abc', 'xyz', 1), null);
	assert.equal(wordAnchorSourceOffset('a b', 'a b', 1), null);
});

test('lineStartFallbackOffset：按渲染前缀定位到点击所在源码行行首', () => {
	assert.equal(
		lineStartFallbackOffset('第一行\n第二行', '第一行\n第二行', 5),
		4,
	);
	assert.equal(
		lineStartFallbackOffset('- 项一\n- 项二', '项一项二', 3),
		7,
	);
	assert.equal(lineStartFallbackOffset('abc', 'abc', 9), 3);
});

test('resolveCaretOffsetInSource：char → word → line 回退阶梯', () => {
	assert.deepEqual(resolveCaretOffsetInSource('abc', 'abc', 1), {
		offset: 1,
		level: 'char',
	});
	const wordSource = 'abc [链接](https://x) 后续';
	const wordResolved = resolveCaretOffsetInSource(
		wordSource,
		'abc 链接 后续',
		8,
	);
	assert.equal(wordResolved?.level, 'word');
	assert.equal(wordResolved?.offset, wordSource.indexOf('后续') + 1);
	assert.deepEqual(
		resolveCaretOffsetInSource('[链接](https://x) 后续', '完全不同的文本', 2),
		{ offset: 0, level: 'line' },
	);
	assert.deepEqual(
		resolveCaretOffsetInSource('| a | b |', 'ab', 1),
		{ offset: 0, level: 'line' },
	);
	assert.equal(
		resolveCaretOffsetInSource('> [!note] 标题', '标题', 1),
		null,
	);
});

test('Section 风格块：标题 / 段落 / 列表快照与映射', () => {
	const heading = elNode('H2', [textNode('标题')]);
	const paragraph = elNode('P', [textNode('段落')]);
	const root = elNode('DIV', [heading, paragraph]);
	assert.equal(snapshotRenderedText(root), '标题\n段落');
	assert.equal(mapRenderedPrefixToSource('## 标题\n段落', '标题\n段落', 3), 6);
	assert.equal(mapRenderedPrefixToSource('## 标题\n段落', '标题\n段落', 5), 8);
	assert.equal(
		snapshotRenderedText(
			elNode('UL', [elNode('LI', [textNode('项一')]), elNode('LI', [textNode('项二')])]),
		),
		'项一\n项二',
	);
	assert.equal(
		mapRenderedPrefixToSource('- 项一\n- 项二', '项一\n项二', 3),
		5,
	);
	assert.deepEqual(
		resolveCaretOffsetInSource('| a | b |', 'ab', 1),
		{ offset: 0, level: 'line' },
	);
	assert.equal(
		resolveCaretOffsetInSource('> [!note] 标题', '标题', 1),
		null,
	);
});

test('captureClickCaret：写入 sourceOffset，contains 不命中 / 抛错降级为 base', () => {
	const text = textNode('hello world');
	const contentEl = {
		nodeType: 1,
		tagName: 'DIV',
		childNodes: [elNode('P', [text])],
		clientLeft: 0,
		clientTop: 0,
		ownerDocument: null,
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		contains: (node) => treeContains(contentEl, node),
	};
	const doc = {
		caretRangeFromPoint: () => ({ startContainer: text, startOffset: 5 }),
	};
	const event = { clientX: 10, clientY: 5 };
	const point = captureClickCaret(contentEl, event, {
		sourceText: 'hello world',
		doc,
	});
	assert.equal(point?.dx, 10);
	assert.equal(point?.dy, 5);
	assert.equal(point?.sourceOffset, 5);
	assert.equal(point?.renderedOffset, 5);
	assert.equal(point?.renderedText, 'hello world');

	const missEl = {
		...contentEl,
		contains: () => false,
	};
	assert.deepEqual(
		captureClickCaret(missEl, event, { sourceText: 'hello world', doc }),
		{ dx: 10, dy: 5 },
	);

	const throwingEl = {
		...contentEl,
		contains: () => {
			throw new Error('boom');
		},
	};
	assert.deepEqual(
		captureClickCaret(throwingEl, event, { sourceText: 'hello world', doc }),
		{ dx: 10, dy: 5 },
	);
	assert.equal(captureClickCaret(null, event), null);
});

test('快照跳过块容器内的纯空白文本节点（块间空白不产生文本）', () => {
	const ul = () =>
		elNode('UL', [
			textNode('\n'),
			elNode('LI', [textNode('项一')]),
			textNode('\n'),
			elNode('LI', [textNode('项二')]),
			textNode('\n'),
		]);
	assert.equal(renderedTextFromTree(ul()), '项一\n项二');
	assert.equal(
		renderedTextFromTree(
			elNode('DIV', [
				elNode('P', [textNode('甲')]),
				textNode('\n'),
				elNode('P', [textNode('乙')]),
			]),
		),
		'甲\n乙',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('OL', [
				textNode('\n'),
				elNode('LI', [textNode('一')]),
				textNode('\n'),
				elNode('LI', [textNode('二')]),
			]),
		),
		'一\n二',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('UL', [
				textNode('\n'),
				elNode('LI', [
					textNode('父'),
					textNode('\n'),
					elNode('UL', [
						textNode('\n'),
						elNode('LI', [textNode('子')]),
						textNode('\n'),
					]),
					textNode('\n'),
				]),
				textNode('\n'),
			]),
		),
		'父\n子',
	);
});

test('行内空白必须保留（仅块容器内块间空白跳过）', () => {
	assert.equal(
		renderedTextFromTree(
			elNode('P', [textNode('a '), elNode('STRONG', [textNode('b')])]),
		),
		'a b',
	);
	assert.equal(
		renderedTextFromTree(elNode('P', [textNode('a '), textNode('b')])),
		'a b',
	);
	assert.equal(
		renderedTextFromTree(
			elNode('UL', [
				elNode('LI', [textNode('a '), elNode('STRONG', [textNode('b')])]),
			]),
		),
		'a b',
	);
});

test('前缀与快照同源：命中被跳过的块间空白节点收敛到前一块末尾', () => {
	const t1 = textNode('项一');
	const t2 = textNode('项二');
	const blank1 = textNode('\n');
	const blank2 = textNode('\n');
	const root = elNode('UL', [
		blank1,
		elNode('LI', [t1]),
		blank2,
		elNode('LI', [t2]),
		textNode('\n'),
	]);
	const snap = renderedTextFromTree(root);
	assert.equal(snap, '项一\n项二');
	const p1 = renderedPrefixFromTree(root, t1, 2);
	assert.equal(p1, 2);
	assert.equal(snap.slice(0, p1), '项一');
	assert.equal(renderedPrefixFromTree(root, t2, 0), 3);
	assert.equal(renderedPrefixFromTree(root, blank2, 0), 2);
	assert.equal(renderedPrefixFromTree(root, blank1, 0), 0);
});

test('本次 Bug 回归：列表项末尾映射到字符级本行行尾', () => {
	assert.equal(mapRenderedPrefixToSource('- 项一\n- 项二', '项一\n项二', 2), 4);
	assert.deepEqual(
		resolveCaretOffsetInSource('- 项一\n- 项二', '项一\n项二', 2),
		{ offset: 4, level: 'char' },
	);
	assert.deepEqual(
		resolveCaretOffsetInSource('- 项一\n- 项二', '项一\n项二', 5),
		{ offset: 9, level: 'char' },
	);
});

test('P1 行定位边界：行尾归属本行行尾、越界 clamp 到末行行尾', () => {
	assert.equal(lineStartFallbackOffset('- 项一\n- 项二', '项一\n项二', 2), 4);
	assert.equal(lineStartFallbackOffset('abc', 'abc', 9), 3);
	assert.deepEqual(resolveCaretOffsetInSource('abc', 'abc', 9), {
		offset: 3,
		level: 'line',
	});
	assert.equal(lineStartFallbackOffset('', '', 3), null);
	assert.equal(lineStartFallbackOffset('abc', 'abc', -1), null);
	assert.equal(lineStartFallbackOffset('abc', 'abc', 1.5), null);
});

test('captureClickCaret：列表块间空白假树回归', () => {
	const text1 = textNode('项一');
	const contentEl = {
		nodeType: 1,
		tagName: 'DIV',
		childNodes: [
			elNode('UL', [
				textNode('\n'),
				elNode('LI', [text1]),
				textNode('\n'),
				elNode('LI', [textNode('项二')]),
				textNode('\n'),
			]),
		],
		clientLeft: 0,
		clientTop: 0,
		ownerDocument: null,
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		contains: (node) => treeContains(contentEl, node),
	};
	const doc = {
		caretRangeFromPoint: () => ({ startContainer: text1, startOffset: 2 }),
	};
	const point = captureClickCaret(
		contentEl,
		{ clientX: 10, clientY: 5 },
		{ sourceText: '- 项一\n- 项二', doc },
	);
	assert.equal(point?.renderedText, '项一\n项二');
	assert.equal(point?.renderedOffset, 2);
	assert.equal(point?.sourceOffset, 4);
});

test('applyCaretPoint：sourceOffset 优先，否则回退 placeCaretByPoint', () => {
	let cursor = -1;
	let options = null;
	let posAtCoordsCalled = false;
	const handle = {
		getEditorView: () => ({
			posAtCoords: () => {
				posAtCoordsCalled = true;
				return 4;
			},
		}),
		setCursor: (offset, opts) => {
			cursor = offset;
			options = opts;
		},
	};
	const hostEl = fakeEl({ left: 10, top: 20 });
	assert.equal(
		applyCaretPoint(handle, hostEl, { dx: 5, dy: 7, sourceOffset: 9 }),
		true,
	);
	assert.equal(cursor, 9);
	assert.equal(posAtCoordsCalled, false);
	assert.equal(options, undefined);

	cursor = -1;
	assert.equal(applyCaretPoint(handle, hostEl, { dx: 5, dy: 7 }), true);
	assert.equal(posAtCoordsCalled, true);
	assert.equal(cursor, 4);
	assert.equal(applyCaretPoint(null, hostEl, { dx: 5, dy: 7 }), false);
	assert.equal(applyCaretPoint(handle, hostEl, null), false);
});

test('applyCaretPoint：scrollIntoView 选项经逻辑落点与像素兜底透传', () => {
	let cursor = -1;
	let options = null;
	let posAtCoordsCalled = false;
	const handle = {
		getEditorView: () => ({
			posAtCoords: () => {
				posAtCoordsCalled = true;
				return 4;
			},
		}),
		setCursor: (offset, opts) => {
			cursor = offset;
			options = opts;
		},
	};
	const hostEl = fakeEl({ left: 10, top: 20 });
	assert.equal(
		applyCaretPoint(handle, hostEl, { dx: 5, dy: 7, sourceOffset: 9 }, {
			scrollIntoView: true,
		}),
		true,
	);
	assert.equal(cursor, 9);
	assert.equal(posAtCoordsCalled, false);
	assert.deepEqual(options, { scrollIntoView: true });

	cursor = -1;
	options = null;
	assert.equal(
		applyCaretPoint(handle, hostEl, { dx: 5, dy: 7 }, { scrollIntoView: true }),
		true,
	);
	assert.equal(posAtCoordsCalled, true);
	assert.equal(cursor, 4);
	assert.deepEqual(options, { scrollIntoView: true });
});

test('placeCaretByPoint：scrollIntoView 选项透传给 setCursor', () => {
	let cursor = -1;
	let options = null;
	const handle = {
		getEditorView: () => ({ posAtCoords: () => 6 }),
		setCursor: (offset, opts) => {
			cursor = offset;
			options = opts;
		},
	};
	const hostEl = fakeEl({ left: 10, top: 20 });
	assert.equal(
		placeCaretByPoint(handle, hostEl, { dx: 5, dy: 7 }, { scrollIntoView: true }),
		true,
	);
	assert.equal(cursor, 6);
	assert.deepEqual(options, { scrollIntoView: true });
});

// ---------------------------------------------------------------------------
// 块顶边落点 blockTop 与对齐算术（[[Plan-20261222-132149]] §3.4）
// ---------------------------------------------------------------------------

test('nearestCaretBlock：向上找最近块且必须严格在 contentEl 内部', () => {
	const block = { tagName: 'LI' };
	const contentEl = {
		contains: (node) => node === block,
	};
	const target = {
		closest: (selector) => {
			assert.equal(selector, CARET_BLOCK_SELECTOR);
			return block;
		},
	};
	assert.equal(nearestCaretBlock(target, contentEl), block);
});

test('nearestCaretBlock：无匹配 / 非元素 / 块等于内容盒 / 不在内容盒内 / 抛错返回 null', () => {
	const contentEl = { contains: () => true };
	assert.equal(
		nearestCaretBlock({ closest: () => null }, contentEl),
		null,
	);
	assert.equal(nearestCaretBlock(null, contentEl), null);
	assert.equal(nearestCaretBlock({}, contentEl), null);
	assert.equal(
		nearestCaretBlock({ closest: () => contentEl }, contentEl),
		null,
	);
	const outside = { tagName: 'P' };
	assert.equal(
		nearestCaretBlock(
			{ closest: () => outside },
			{ contains: () => false },
		),
		null,
	);
	assert.equal(
		nearestCaretBlock(
			{
				closest: () => {
					throw new Error('boom');
				},
			},
			contentEl,
		),
		null,
	);
});

test('blockTopFromRect：块顶相对内容盒内容顶偏移', () => {
	assert.equal(blockTopFromRect({ top: 88 }, box), 30);
	assert.equal(blockTopFromRect(null, box), null);
	assert.equal(blockTopFromRect({ top: 88 }, null), null);
	assert.equal(blockTopFromRect({ top: Number.NaN }, box), null);
});

test('pointFromEvent：命中块祖先时写入 blockTop 且 dx/dy 不变', () => {
	const block = {
		getBoundingClientRect: () => ({ top: 63 }),
	};
	const el = {
		clientLeft: 2,
		clientTop: 3,
		ownerDocument: {
			defaultView: {
				getComputedStyle: () => ({
					paddingLeft: '10px',
					paddingTop: '5px',
				}),
			},
		},
		getBoundingClientRect: () => ({
			left: 100,
			top: 50,
			...box,
		}),
		contains: (node) => node === block,
	};
	const event = {
		clientX: 120,
		clientY: 70,
		target: { closest: () => block },
	};
	const point = pointFromEvent(el, event);
	assert.deepEqual(point, { dx: 8, dy: 12, blockTop: 5 });
});

test('pointFromEvent：无块祖先时不写入 blockTop 键', () => {
	const el = fakeEl({ left: 10, top: 20 });
	const event = {
		clientX: 15,
		clientY: 27,
		target: { closest: () => null },
	};
	const point = pointFromEvent(el, event);
	assert.equal(Object.prototype.hasOwnProperty.call(point, 'blockTop'), false);
	assert.deepEqual(point, { dx: 5, dy: 7 });
});

test('captureClickCaret：命中源码偏移时同时保留 blockTop', () => {
	const text1 = textNode('项一');
	const block = { tagName: 'LI', getBoundingClientRect: () => ({ top: 30 }) };
	const contentEl = {
		nodeType: 1,
		tagName: 'DIV',
		childNodes: [
			elNode('UL', [
				textNode('\n'),
				elNode('LI', [text1]),
				textNode('\n'),
			]),
		],
		clientLeft: 0,
		clientTop: 0,
		ownerDocument: null,
		getBoundingClientRect: () => ({ left: 0, top: 10 }),
		contains: (node) => treeContains(contentEl, node) || node === block,
	};
	const doc = {
		caretRangeFromPoint: () => ({ startContainer: text1, startOffset: 2 }),
	};
	const point = captureClickCaret(
		contentEl,
		{ clientX: 10, clientY: 25, target: { closest: () => block } },
		{ sourceText: '- 项一', doc },
	);
	assert.equal(point?.sourceOffset, 4);
	assert.equal(point?.blockTop, 20);
});

test('captureClickCaret：降级返回 base 时仍保留 blockTop', () => {
	const block = { tagName: 'LI', getBoundingClientRect: () => ({ top: 30 }) };
	const contentEl = {
		nodeType: 1,
		tagName: 'DIV',
		childNodes: [],
		clientLeft: 0,
		clientTop: 0,
		ownerDocument: null,
		getBoundingClientRect: () => ({ left: 0, top: 10 }),
		contains: (node) => node === block,
	};
	const doc = {
		caretRangeFromPoint: () => null,
	};
	const point = captureClickCaret(
		contentEl,
		{ clientX: 10, clientY: 25, target: { closest: () => block } },
		{ sourceText: '- 项一', doc },
	);
	assert.equal(point?.sourceOffset, undefined);
	assert.equal(point?.blockTop, 20);
});

test('caretAlignTargetTop / computeBlockAlignDelta：算术与非有限输入', () => {
	assert.equal(caretAlignTargetTop(200, 30), 230);
	assert.equal(computeBlockAlignDelta(260, 230), 30);
	assert.equal(computeBlockAlignDelta(230, 230), 0);
	assert.equal(computeBlockAlignDelta(Number.NaN, 230), null);
	assert.equal(computeBlockAlignDelta(260, Number.NaN), null);
	assert.equal(
		computeBlockAlignDelta(260, Number.POSITIVE_INFINITY),
		null,
	);
});

test('pointFromEvent：存在外滚容器时 blockTop 以滚动内容坐标为基准', () => {
	const doc = {
		defaultView: {
			getComputedStyle: (node) => ({
				paddingLeft: '0px',
				paddingTop: node.__padTop ?? '0px',
			}),
		},
	};
	const block = { getBoundingClientRect: () => ({ top: 250 }) };
	const scrollEl = {
		__padTop: '4px',
		clientLeft: 0,
		clientTop: 2,
		scrollTop: 300,
		ownerDocument: doc,
		getBoundingClientRect: () => ({ left: 0, top: 100 }),
	};
	const el = {
		clientLeft: 0,
		clientTop: 0,
		ownerDocument: doc,
		getBoundingClientRect: () => ({ left: 0, top: 20 }),
		contains: () => true,
		closest: (selector) => {
			assert.equal(selector, '.ioto-task-view__scroll');
			return scrollEl;
		},
	};
	const event = {
		clientX: 10,
		clientY: 25,
		target: { closest: () => block },
	};
	const point = pointFromEvent(el, event);
	assert.equal(point.blockTop, 250 + 300 - (100 + 2 + 4));
});
