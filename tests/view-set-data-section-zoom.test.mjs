import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// setViewData 消费外部写盘保留「只看本节」一次性标记（[[Research-20270101-222155]] 方案 A /
// [[Plan-20270101-222555]] S6）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { IOTOTaskView } = await jiti.import('../src/views/iotoTaskView.ts');
const {
	consumeExternalSectionZoomPreserve,
	setExternalSectionZoomPreserve,
} = await jiti.import(
	'../src/views/ioto-task/task-view-section-zoom.ts',
);

const ORIGINAL_DATA = '# 任务\n- [ ] 甲\n';
const NEW_DATA = '# 任务\n- [ ] 甲\n- [ ] 乙\n';
const PRESERVE_PATH = '3-任务/项目/任务-甲.md';

function makeCtx({
	pending = null,
	filePath = PRESERVE_PATH,
	sectionZoomLine = 5,
} = {}) {
	const renderCalls = [];
	const clearCalls = [];
	const ctx = {
		app: {},
		file: { path: filePath },
		continuationCollapsed: new Set(),
		collapsedSections: new Set(),
		subtasksCollapsed: new Set(),
		searchQuery: '',
		searchInputEl: null,
		searchBarEl: null,
		refreshSearchToggleState() {},
		data: ORIGINAL_DATA,
		lastLoadedText: ORIGINAL_DATA,
		zoomLine: 3,
		sectionZoomLine,
		sectionZoomScrollTop: 120,
		sectionZoomPrevSelectedLine: 7,
		primarySectionLine: 9,
		pendingExternalSectionZoomPreserve: pending,
		renderNote(data, options) {
			renderCalls.push([data, options]);
		},
		takePendingLeafFolds() {
			return null;
		},
		clear() {
			clearCalls.push('clear');
			// 模拟真实 clear() 的节聚焦清零与标记清理
			this.sectionZoomLine = null;
			this.sectionZoomScrollTop = null;
			this.sectionZoomPrevSelectedLine = null;
			this.pendingExternalSectionZoomPreserve = null;
			this.zoomLine = null;
		},
	};
	ctx.__renderCalls = renderCalls;
	ctx.__clearCalls = clearCalls;
	return ctx;
}

const hydrateNoop = [
	'hydrateContinuationFolds',
	'hydrateSectionFolds',
	'hydrateSubtaskFolds',
	'hydrateSearchQuery',
];

// 这些 hydrate 函数在 setViewData(clear=false) 下不会调用；clear=true 分支只验证
// clear 已经被调用且聚焦态清零，这里给观察用桩避免触碰真实 DOM。
function stubHydrates(ctx) {
	for (const name of hydrateNoop) {
		ctx[name] = () => {};
	}
	return ctx;
}

function isPendingCleared(value) {
	return value === null;
}

test('setViewData：标记匹配 + clear=false → 三字段保留、标记清空、zoomLine 归零、renderNote 被调用', () => {
	const ctx = stubHydrates(
		makeCtx({
			pending: { path: PRESERVE_PATH, expectedData: NEW_DATA },
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.sectionZoomLine, 5);
	assert.equal(ctx.sectionZoomScrollTop, 120);
	assert.equal(ctx.sectionZoomPrevSelectedLine, 7);
	assert.equal(isPendingCleared(ctx.pendingExternalSectionZoomPreserve), true);
	assert.equal(ctx.zoomLine, null);
	assert.deepEqual(ctx.__renderCalls, [[NEW_DATA, undefined]]);
	assert.equal(ctx.data, NEW_DATA);
	assert.equal(ctx.lastLoadedText, NEW_DATA);
});

test('setViewData：无标记 + clear=false → 回归现状清零', () => {
	const ctx = stubHydrates(makeCtx());
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.sectionZoomLine, null);
	assert.equal(ctx.sectionZoomScrollTop, null);
	assert.equal(ctx.sectionZoomPrevSelectedLine, null);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);
});

test('setViewData：标记路径不符 → 清零且标记被清空（一次性不污染）', () => {
	const ctx = stubHydrates(
		makeCtx({
			pending: { path: '3-任务/项目/其它.md', expectedData: NEW_DATA },
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.sectionZoomLine, null);
	assert.equal(ctx.sectionZoomScrollTop, null);
	assert.equal(ctx.sectionZoomPrevSelectedLine, null);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);
});

test('setViewData：data !== expectedData → 清零且标记被清空', () => {
	const ctx = stubHydrates(
		makeCtx({
			pending: { path: PRESERVE_PATH, expectedData: '其它写入结果' },
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);

	assert.equal(ctx.sectionZoomLine, null);
	assert.equal(ctx.sectionZoomScrollTop, null);
	assert.equal(ctx.sectionZoomPrevSelectedLine, null);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);
});

test('setViewData：clear=true 即使有匹配标记 → 走 clear() 清零，不保留聚焦态', () => {
	const ctx = stubHydrates(
		makeCtx({
			pending: { path: PRESERVE_PATH, expectedData: NEW_DATA },
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, true);

	assert.deepEqual(ctx.__clearCalls, ['clear']);
	assert.equal(ctx.sectionZoomLine, null);
	assert.equal(ctx.sectionZoomScrollTop, null);
	assert.equal(ctx.sectionZoomPrevSelectedLine, null);
	assert.equal(isPendingCleared(ctx.pendingExternalSectionZoomPreserve), true);
});

test('setViewData：一次性消费 —— 首次匹配保留，紧接着第二次无标记清零', () => {
	const ctx = stubHydrates(
		makeCtx({
			pending: { path: PRESERVE_PATH, expectedData: NEW_DATA },
		}),
	);
	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);
	assert.equal(ctx.sectionZoomLine, 5);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);

	IOTOTaskView.prototype.setViewData.call(ctx, NEW_DATA, false);
	assert.equal(ctx.sectionZoomLine, null);
	assert.equal(ctx.sectionZoomScrollTop, null);
	assert.equal(ctx.sectionZoomPrevSelectedLine, null);
});

test('宿主辅助：setExternalSectionZoomPreserve / consumeExternalSectionZoomPreserve 纯行为', () => {
	const ctx = {
		file: { path: PRESERVE_PATH },
		pendingExternalSectionZoomPreserve: null,
	};

	assert.equal(consumeExternalSectionZoomPreserve(ctx, NEW_DATA), false);

	setExternalSectionZoomPreserve(ctx, {
		path: PRESERVE_PATH,
		expectedData: NEW_DATA,
	});
	assert.equal(consumeExternalSectionZoomPreserve(ctx, NEW_DATA), true);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);
	// 一次性：再消费为 false
	assert.equal(consumeExternalSectionZoomPreserve(ctx, NEW_DATA), false);

	setExternalSectionZoomPreserve(ctx, {
		path: PRESERVE_PATH,
		expectedData: NEW_DATA,
	});
	assert.equal(consumeExternalSectionZoomPreserve(ctx, '其它内容'), false);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);

	setExternalSectionZoomPreserve(ctx, {
		path: '3-任务/项目/其它.md',
		expectedData: NEW_DATA,
	});
	assert.equal(consumeExternalSectionZoomPreserve(ctx, NEW_DATA), false);
	assert.equal(ctx.pendingExternalSectionZoomPreserve, null);

	// 置 null 不报错
	setExternalSectionZoomPreserve(ctx, null);
	assert.equal(consumeExternalSectionZoomPreserve(ctx, NEW_DATA), false);
});
