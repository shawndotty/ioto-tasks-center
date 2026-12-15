import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 只锁纯几何（[[Plan-20261215-145510]] §二.1）：下方优先 / 翻上方 / 上下都不足限高夹取 /
// 水平左右夹取 / 窄可视区宽度夹取 / 非法 bounds 返回 null。镜像测量依赖真实 DOM，真机验收。

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
});

const {
	CARET_POPOVER_GAP,
	CARET_POPOVER_MARGIN,
	CARET_POPOVER_MAX_HEIGHT,
	CARET_POPOVER_MAX_WIDTH,
	computeCaretPopoverPlacement,
} = await jiti.import('../src/ui/textarea-caret-position.ts');

function placement(overrides = {}) {
	return computeCaretPopoverPlacement({
		anchor: { top: 100, bottom: 120, left: 50, height: 20 },
		popupWidth: 300,
		popupHeight: 100,
		bounds: { top: 0, bottom: 600, left: 0, right: 760 },
		...overrides,
	});
}

test('常量与计划一致', () => {
	assert.equal(CARET_POPOVER_GAP, 4);
	assert.equal(CARET_POPOVER_MARGIN, 4);
	assert.equal(CARET_POPOVER_MAX_WIDTH, 360);
	assert.equal(CARET_POPOVER_MAX_HEIGHT, 240);
});

test('下方空间充足：贴着光标行下方展示', () => {
	const r = placement();
	assert.equal(r.placement, 'below');
	assert.equal(r.top, 124);
	assert.equal(r.left, 50);
	assert.equal(r.maxHeight, null);
	assert.equal(r.maxWidth, 360);
});

test('下方不足、上方充足：翻到光标行上方', () => {
	const r = placement({
		bounds: { top: 0, bottom: 200, left: 0, right: 760 },
		anchor: { top: 150, bottom: 170, left: 50, height: 20 },
	});
	assert.equal(r.placement, 'above');
	assert.equal(r.top, 46);
	assert.equal(r.maxHeight, null);
});

test('上下都不足：限高滚动并落在可视区内（下方更大）', () => {
	const r = placement({
		bounds: { top: 0, bottom: 200, left: 0, right: 400 },
		anchor: { top: 80, bottom: 100, left: 20, height: 20 },
	});
	assert.equal(r.placement, 'clamped');
	assert.equal(r.maxHeight, 92);
	assert.equal(r.top, 104);
	assert.ok(r.top >= 0 + CARET_POPOVER_MARGIN);
	assert.ok(r.top + r.maxHeight <= 200 - CARET_POPOVER_MARGIN);
});

test('上下都不足：上方更大时贴可视区上沿', () => {
	const r = placement({
		bounds: { top: 0, bottom: 300, left: 0, right: 400 },
		anchor: { top: 200, bottom: 220, left: 20, height: 20 },
		popupHeight: 200,
	});
	assert.equal(r.placement, 'clamped');
	assert.equal(r.maxHeight, 192);
	assert.equal(r.top, 4);
});

test('上下都不足：限高不超过 240', () => {
	const r = placement({
		bounds: { top: 0, bottom: 600, left: 0, right: 400 },
		anchor: { top: 100, bottom: 120, left: 20, height: 20 },
		popupHeight: 500,
	});
	assert.equal(r.placement, 'clamped');
	assert.equal(r.maxHeight, 240);
});

test('水平左边界触发：left 收敛到 bounds.left + margin', () => {
	const r = placement({
		anchor: { top: 100, bottom: 120, left: -20, height: 20 },
	});
	assert.equal(r.left, 4);
});

test('水平右边界触发：left = bounds.right - margin - 有效宽度', () => {
	const r = placement({
		anchor: { top: 100, bottom: 120, left: 740, height: 20 },
	});
	assert.equal(r.left, 760 - 4 - 300);
});

test('maxWidth = min(360, 可视区宽度)，窄可视区时宽度被夹取', () => {
	const r = placement({
		popupWidth: 360,
		bounds: { top: 0, bottom: 600, left: 0, right: 300 },
		anchor: { top: 100, bottom: 120, left: 100, height: 20 },
	});
	assert.equal(r.maxWidth, 300);
	assert.equal(r.left, 4);
});

test('bounds 宽或高 ≤ 0 时返回 null', () => {
	assert.equal(
		placement({ bounds: { top: 0, bottom: 600, left: 10, right: 10 } }),
		null,
	);
	assert.equal(
		placement({ bounds: { top: 100, bottom: 100, left: 0, right: 760 } }),
		null,
	);
});

test('默认参数与显式传参结果一致', () => {
	const input = {
		anchor: { top: 80, bottom: 100, left: 20, height: 20 },
		popupWidth: 300,
		popupHeight: 100,
		bounds: { top: 0, bottom: 200, left: 0, right: 400 },
	};
	const withDefaults = computeCaretPopoverPlacement(input);
	const explicit = computeCaretPopoverPlacement({
		...input,
		gap: CARET_POPOVER_GAP,
		margin: CARET_POPOVER_MARGIN,
		maxWidth: CARET_POPOVER_MAX_WIDTH,
		maxHeight: CARET_POPOVER_MAX_HEIGHT,
	});
	assert.deepEqual(withDefaults, explicit);
});

test('幂等：同输入多次调用返回相同结果', () => {
	const input = {
		anchor: { top: 80, bottom: 100, left: 20, height: 20 },
		popupWidth: 300,
		popupHeight: 100,
		bounds: { top: 0, bottom: 200, left: 0, right: 400 },
	};
	assert.deepEqual(
		computeCaretPopoverPlacement(input),
		computeCaretPopoverPlacement(input),
	);
});
