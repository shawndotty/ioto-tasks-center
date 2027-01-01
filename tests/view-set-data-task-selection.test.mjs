import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// setViewData 消费外部写盘选中新任务一次性标记（[[Research-20270101-224118]] 方案 A /
// [[Plan-20270101-224549]] S7.2）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { IOTOTaskView } = await jiti.import('../src/views/iotoTaskView.ts');
const {
	consumeExternalTaskSelection,
	setExternalTaskSelection,
	canApplyExternalTaskSelection,
} = await jiti.import(
	'../src/views/ioto-task/task-view-external-selection.ts',
);

const ORIGINAL_DATA = '# 任务\n- [ ] 甲\n- [ ] 乙\n';
const NEW_DATA = '# 任务\n- [ ] 甲\n- [ ] 乙\n- [ ] 新任务\n';
const TASK_PATH = '3-任务/项目/任务-甲.md';

function makeCard(line, { sectionStartLine = 0, initialSelected = false } = {}) {
	const classes = new Set(initialSelected ? ['is-selected'] : []);
	const card = {
		line,
		classes,
		focusCalls: 0,
		addClass(name) {
			classes.add(name);
		},
		removeClass(name) {
			classes.delete(name);
		},
		hasClass(name) {
			return classes.has(name);
		},
		focus() {
			card.focusCalls += 1;
		},
		closest(selector) {
			if (
				sectionStartLine === null ||
				!selector.includes('ioto-task-view__section')
			) {
				return null;
			}
			return { dataset: { startLine: String(sectionStartLine) } };
		},
	};
	return card;
}

function makeCtx({
	pendingSelection = null,
	pendingZoom = null,
	filePath = TASK_PATH,
	sectionZoomLine = null,
	editingKind = null,
	selectedLine = null,
	multiLines = [],
	multiAnchor = null,
	cards = [],
	fallbackLine = null,
} = {}) {
	const renderCalls = [];
	const clearCalls = [];
	const cancelDeleteCalls = [];
	const refreshDeleteCalls = [];
	const scrollCalls = [];
	const beginEditCalls = [];
	const cardMap = new Map();
	for (const card of cards) {
		cardMap.set(card.line, card);
	}
	const ctx = {
		app: {},
		file: { path: filePath },
		editingKind,
		continuationCollapsed: new Set(),
		collapsedSections: new Set(),
		subtasksCollapsed: new Set(),
		searchQuery: '',
		searchInputEl: null,
		searchBarEl: null,
		refreshSearchToggleState() {},
		data: ORIGINAL_DATA,
		lastLoadedText: ORIGINAL_DATA,
		zoomLine: null,
		sectionZoomLine,
		sectionZoomScrollTop: 120,
		sectionZoomPrevSelectedLine: 7,
		primarySectionLine: 9,
		pendingExternalSectionZoomPreserve: pendingZoom,
		pendingExternalTaskSelection: pendingSelection,
		selectedLine,
		multiLines: new Set(multiLines),
		multiAnchor,
		contentEl: {
			querySelector(selector) {
				const match = /data-line="(-?\d+)"/.exec(selector);
				if (!match) {
					return null;
				}
				return cardMap.get(Number(match[1])) ?? null;
			},
		},
		queryCard(line) {
			return cardMap.get(line) ?? null;
		},
		renderNote(data, options) {
			renderCalls.push([data, options]);
			// 模拟整树重建：旧 DOM 类清空；再模拟 syncSelectionClass 的选中回填。
			for (const card of cardMap.values()) {
				card.classes.clear();
			}
			if (ctx.selectedLine === null || ctx.zoomLine !== null) {
				return;
			}
			const card = cardMap.get(ctx.selectedLine) ?? null;
			const inZoomedSection =
				ctx.sectionZoomLine === null ||
				card?.closest('.ioto-task-view__section')?.dataset.startLine ===
					String(ctx.sectionZoomLine);
			if (card && inZoomedSection) {
				card.addClass('is-selected');
			} else {
				ctx.selectedLine = fallbackLine;
				if (fallbackLine !== null) {
					cardMap.get(fallbackLine)?.addClass('is-selected');
				}
			}
		},
		takePendingLeafFolds() {
			return null;
		},
		cancelPendingDelete(refocus) {
			cancelDeleteCalls.push(refocus);
		},
		refreshDeleteButtonVisibility() {
			refreshDeleteCalls.push(true);
		},
		scrollCardIntoView(cardEl) {
			scrollCalls.push(cardEl);
		},
		async beginEdit(line) {
			beginEditCalls.push(line);
		},
		clear() {
			clearCalls.push('clear');
			this.sectionZoomLine = null;
			this.sectionZoomScrollTop = null;
			this.sectionZoomPrevSelectedLine = null;
			this.pendingExternalSectionZoomPreserve = null;
			this.pendingExternalTaskSelection = null;
			this.zoomLine = null;
			this.selectedLine = null;
			this.multiLines = new Set();
			this.multiAnchor = null;
		},
	};
	ctx.__renderCalls = renderCalls;
	ctx.__clearCalls = clearCalls;
	ctx.__cancelDeleteCalls = cancelDeleteCalls;
	ctx.__refreshDeleteCalls = refreshDeleteCalls;
	ctx.__scrollCalls = scrollCalls;
	ctx.__beginEditCalls = beginEditCalls;
	ctx.__cards = cardMap;
	return ctx;
}

const hydrateNoop = [
	'hydrateContinuationFolds',
	'hydrateSectionFolds',
	'hydrateSubtaskFolds',
	'hydrateSearchQuery',
];

function stubHydrates(ctx) {
	for (const name of hydrateNoop) {
		ctx[name] = () => {};
	}
	return ctx;
}

function targetFor(line, data = NEW_DATA, path = TASK_PATH) {
	return { path, expectedData: data, line };
}

test('setViewData：匹配 + clear=false + 非编辑态 + 新卡存在 → 选中新任务、旧选中摘类、不抢焦点不入编辑', () => {
	const oldCard = makeCard(1, { initialSelected: true });
	const newCard = makeCard(4);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: 1,
			cards: [oldCard, newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.selectedLine, 4);
	assert.equal(newCard.hasClass('is-selected'), true);
	assert.equal(oldCard.hasClass('is-selected'), false);
	assert.equal(ctx.pendingExternalTaskSelection, null);
	assert.equal(ctx.__renderCalls.length, 1);
	assert.equal(ctx.__renderCalls[0][0], NEW_DATA);
	assert.deepEqual(ctx.__beginEditCalls, []);
	assert.equal(oldCard.focusCalls + newCard.focusCalls, 0);
	assert.deepEqual(ctx.__cancelDeleteCalls, [false]);
	assert.deepEqual(ctx.__scrollCalls, [newCard]);
	assert.equal(ctx.__renderCalls.length, 1);
});

test('setViewData：renderNote 调用瞬间 selectedLine 已切到新行（供 syncSelectionClass 回填）', () => {
	let seenLineAtRender = null;
	const newCard = makeCard(4);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: null,
			cards: [newCard],
		}),
	);
	const originalRender = ctx.renderNote;
	ctx.renderNote = function (data, options) {
		seenLineAtRender = ctx.selectedLine;
		originalRender.call(ctx, data, options);
	};
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);
	assert.equal(seenLineAtRender, 4);
	assert.equal(ctx.selectedLine, 4);
});

test('setViewData：新卡不可见 → 撤销「第一张可见卡」兜底，原卡可见则恢复原选中', () => {
	const prevCard = makeCard(3, { initialSelected: true });
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: 3,
			cards: [prevCard],
			fallbackLine: 3,
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.selectedLine, 3);
	assert.equal(prevCard.hasClass('is-selected'), true);
	assert.equal(ctx.pendingExternalTaskSelection, null);
});

test('setViewData：新卡不可见且原卡也不可见 → selectedLine 恢复 null，不误选第一张可见卡', () => {
	const fallbackCard = makeCard(9);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: null,
			cards: [fallbackCard],
			fallbackLine: 9,
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.selectedLine, null);
	assert.equal(fallbackCard.hasClass('is-selected'), false);
	assert.equal(ctx.pendingExternalTaskSelection, null);
});

test('setViewData：编辑态（editingKind 非空）→ 标记被消费清空，但 selectedLine 不变、renderNote 照常调用', () => {
	const oldCard = makeCard(1, { initialSelected: true });
	const newCard = makeCard(4);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			editingKind: 'card',
			selectedLine: 1,
			cards: [oldCard, newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.pendingExternalTaskSelection, null);
	assert.equal(ctx.selectedLine, 1);
	assert.equal(ctx.__renderCalls.length, 1);
	assert.equal(ctx.__cancelDeleteCalls.length, 0);
});

test('setViewData：clear=true 即使有匹配标记 → 走 clear()，不应用选中、标记被清空', () => {
	const newCard = makeCard(4);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: 1,
			cards: [newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, true);

	assert.deepEqual(ctx.__clearCalls, ['clear']);
	assert.equal(ctx.selectedLine, null);
	assert.equal(newCard.hasClass('is-selected'), false);
	assert.equal(ctx.pendingExternalTaskSelection, null);
	assert.equal(ctx.__renderCalls.length, 1);
});

test('setViewData：路径不符 / data !== expectedData → 不应用选中，标记被清空（一次性不污染）', () => {
	const newCard = makeCard(4);
	const pathCtx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4, NEW_DATA, '3-任务/项目/其它.md'),
			selectedLine: 2,
			cards: [makeCard(2), newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(pathCtx, NEW_DATA, false);
	assert.equal(pathCtx.selectedLine, 2);
	assert.equal(newCard.hasClass('is-selected'), false);
	assert.equal(pathCtx.pendingExternalTaskSelection, null);

	const dataCtx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4, '其它写入结果'),
			selectedLine: 2,
			cards: [makeCard(2), newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(dataCtx, NEW_DATA, false);
	assert.equal(dataCtx.selectedLine, 2);
	assert.equal(newCard.hasClass('is-selected'), false);
	assert.equal(dataCtx.pendingExternalTaskSelection, null);
});

test('setViewData：一次性消费 —— 第一次匹配生效，紧接着第二次无标记保持现状', () => {
	const newCard = makeCard(4);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: null,
			cards: [newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);
	assert.equal(ctx.selectedLine, 4);
	assert.equal(ctx.pendingExternalTaskSelection, null);

	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);
	assert.equal(ctx.selectedLine, 4);
	assert.equal(newCard.hasClass('is-selected'), true);
	assert.equal(ctx.__cancelDeleteCalls.length, 1);
});

test('setViewData：多选态下外部创建 → 多选清空、新任务单选选中', () => {
	const anchorCard = makeCard(1, { initialSelected: true });
	const memberCard = makeCard(2, { initialSelected: true });
	const newCard = makeCard(4);
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			selectedLine: 1,
			multiLines: [2],
			multiAnchor: 1,
			cards: [anchorCard, memberCard, newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.selectedLine, 4);
	assert.equal(ctx.multiLines.size, 0);
	assert.equal(ctx.multiAnchor, null);
	assert.equal(newCard.hasClass('is-selected'), true);
	assert.equal(anchorCard.hasClass('is-selection-anchor'), false);
});

test('setViewData：与「只看本节」同帧 —— 两标记同时匹配时聚焦保留且新任务被选中', () => {
	const newCard = makeCard(4, { sectionStartLine: 5 });
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			pendingZoom: { path: TASK_PATH, expectedData: NEW_DATA },
			sectionZoomLine: 5,
			selectedLine: null,
			cards: [newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.sectionZoomLine, 5);
	assert.equal(ctx.sectionZoomScrollTop, 120);
	assert.equal(ctx.selectedLine, 4);
	assert.equal(newCard.hasClass('is-selected'), true);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);
	assert.equal(ctx.pendingExternalTaskSelection, null);
});

test('setViewData：只有选中标记（无聚焦保留）→ 聚焦态清零但新任务仍被选中', () => {
	const newCard = makeCard(4, { sectionStartLine: 5 });
	const ctx = stubHydrates(
		makeCtx({
			pendingSelection: targetFor(4),
			sectionZoomLine: 5,
			selectedLine: null,
			cards: [newCard],
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.sectionZoomLine, null);
	assert.equal(ctx.selectedLine, 4);
	assert.equal(newCard.hasClass('is-selected'), true);
});

test('宿主辅助：setExternalTaskSelection / consumeExternalTaskSelection / canApplyExternalTaskSelection 纯行为', () => {
	const ctx = {
		file: { path: TASK_PATH },
		pendingExternalTaskSelection: null,
	};

	assert.equal(consumeExternalTaskSelection(ctx, NEW_DATA), null);

	setExternalTaskSelection(ctx, targetFor(4));
	assert.equal(consumeExternalTaskSelection(ctx, NEW_DATA), 4);
	assert.equal(ctx.pendingExternalTaskSelection, null);
	// 一次性：再消费为 null
	assert.equal(consumeExternalTaskSelection(ctx, NEW_DATA), null);

	setExternalTaskSelection(ctx, targetFor(4));
	assert.equal(consumeExternalTaskSelection(ctx, '其它内容'), null);
	assert.equal(ctx.pendingExternalTaskSelection, null);

	setExternalTaskSelection(ctx, targetFor(4, NEW_DATA, '3-任务/项目/其它.md'));
	assert.equal(consumeExternalTaskSelection(ctx, NEW_DATA), null);
	assert.equal(ctx.pendingExternalTaskSelection, null);

	setExternalTaskSelection(ctx, null);
	assert.equal(consumeExternalTaskSelection(ctx, NEW_DATA), null);

	assert.equal(canApplyExternalTaskSelection({ editingKind: null }), true);
	assert.equal(canApplyExternalTaskSelection({ editingKind: 'card' }), false);
	assert.equal(canApplyExternalTaskSelection({ editingKind: 'section' }), false);
});
