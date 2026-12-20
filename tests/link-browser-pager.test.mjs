import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	LINK_BROWSER_PAGE_SIZE,
	clampPage,
	nextPageForStep,
	pageCountOf,
	pageOfIndex,
	pageSlice,
} = await jiti.import('../src/tasks-center/link-browser-pager.ts');

test('常量：每页 100 条', () => {
	assert.equal(LINK_BROWSER_PAGE_SIZE, 100);
});

test('pageCountOf：空结果 / 边界 / 非法 total', () => {
	assert.equal(pageCountOf(0), 1);
	assert.equal(pageCountOf(1), 1);
	assert.equal(pageCountOf(100), 1);
	assert.equal(pageCountOf(101), 2);
	assert.equal(pageCountOf(200), 2);
	assert.equal(pageCountOf(201), 3);
	assert.equal(pageCountOf(-5), 1);
	assert.equal(pageCountOf(Number.NaN), 1);
	assert.equal(pageCountOf(10, 5), 2);
	assert.equal(pageCountOf(10, 0), 1);
});

test('clampPage：夹到有效区间并处理非法页码', () => {
	assert.equal(clampPage(1, 0), 1);
	assert.equal(clampPage(5, 250), 3);
	assert.equal(clampPage(0, 250), 1);
	assert.equal(clampPage(-3, 250), 1);
	assert.equal(clampPage(Number.NaN, 250), 1);
	assert.equal(clampPage(2.9, 250), 2);
	assert.equal(clampPage(1, 250), 1);
});

test('pageOfIndex：全局序号 → 页码，越界夹取', () => {
	assert.equal(pageOfIndex(0, 0), 1);
	assert.equal(pageOfIndex(0, 201), 1);
	assert.equal(pageOfIndex(99, 201), 1);
	assert.equal(pageOfIndex(100, 201), 2);
	assert.equal(pageOfIndex(200, 201), 3);
	assert.equal(pageOfIndex(999, 201), 3);
	assert.equal(pageOfIndex(-1, 201), 1);
	assert.equal(pageOfIndex(Number.NaN, 201), 1);
});

test('nextPageForStep：页步进并夹边', () => {
	assert.equal(nextPageForStep(1, 1, 250), 2);
	assert.equal(nextPageForStep(1, 3, 250), 3);
	assert.equal(nextPageForStep(-1, 1, 250), 1);
	assert.equal(nextPageForStep(-1, 2, 250), 1);
	assert.equal(nextPageForStep(0, 2, 250), 2);
	assert.equal(nextPageForStep(Number.NaN, 2, 250), 2);
});

test('pageSlice：空结果与切片边界', () => {
	assert.deepEqual(pageSlice([], 3), {
		items: [],
		page: 1,
		totalPages: 1,
		total: 0,
		startIndex: 0,
		endIndex: 0,
	});

	const entries = Array.from({ length: 205 }, (_, index) => index);
	const first = pageSlice(entries, 1);
	assert.equal(first.page, 1);
	assert.equal(first.totalPages, 3);
	assert.equal(first.total, 205);
	assert.equal(first.startIndex, 0);
	assert.equal(first.endIndex, 100);
	assert.equal(first.items.length, 100);
	assert.equal(first.items[0], 0);
	assert.equal(first.items[99], 99);

	const second = pageSlice(entries, 2);
	assert.equal(second.page, 2);
	assert.equal(second.startIndex, 100);
	assert.equal(second.endIndex, 200);
	assert.equal(second.items[0], 100);

	const last = pageSlice(entries, 99);
	assert.equal(last.page, 3);
	assert.equal(last.startIndex, 200);
	assert.equal(last.endIndex, 205);
	assert.deepEqual(last.items, [200, 201, 202, 203, 204]);

	// 不修改传入数组
	assert.equal(entries.length, 205);
});
