import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { getAllSubtaskFoldState, applyAllSubtaskFold } = await jiti.import(
	'../src/views/tasks-center/all-subtask-fold.ts',
);

const A = '3-任务/P/父.md';
const B = '3-任务/P/子.md';
const C = '3-任务/P/孙.md';

test('空 keys：canFold=false 且 allCollapsed=false，apply 不改动集合', () => {
	assert.deepEqual(getAllSubtaskFoldState([], new Set()), {
		canFold: false,
		allCollapsed: false,
	});
	// 即便集合里残留旧键，空 keys 也不允许判成「全折叠」。
	assert.deepEqual(getAllSubtaskFoldState([], new Set([A])), {
		canFold: false,
		allCollapsed: false,
	});

	const collapsed = new Set([A]);
	applyAllSubtaskFold([], collapsed);
	assert.deepEqual([...collapsed], [A]);
});

test('keys 非空、集合空：未全折叠，apply 后每个 key 都进集合', () => {
	const keys = [A, B, C];
	assert.deepEqual(getAllSubtaskFoldState(keys, new Set()), {
		canFold: true,
		allCollapsed: false,
	});

	const collapsed = new Set();
	applyAllSubtaskFold(keys, collapsed);
	assert.deepEqual([...collapsed].sort(), [...keys].sort());
});

test('keys 全在集合：全折叠，apply 后集合清空（展开全部）', () => {
	const keys = [A, B, C];
	assert.deepEqual(getAllSubtaskFoldState(keys, new Set(keys)), {
		canFold: true,
		allCollapsed: true,
	});

	const collapsed = new Set(keys);
	applyAllSubtaskFold(keys, collapsed);
	assert.equal(collapsed.size, 0);
});

test('keys 只在部分集合里：未全折叠，apply 整组折叠而非先展开已折叠项', () => {
	const keys = [A, B, C];
	assert.deepEqual(getAllSubtaskFoldState(keys, new Set([A])), {
		canFold: true,
		allCollapsed: false,
	});

	const collapsed = new Set([A]);
	applyAllSubtaskFold(keys, collapsed);
	assert.deepEqual([...collapsed].sort(), [...keys].sort());
});

test('「展开全部」clear 只清传入集合，另一个 Set 不受影响', () => {
	const keys = [A, B];
	const collapsed = new Set(keys);
	const unrelated = new Set(keys);
	applyAllSubtaskFold(keys, collapsed);
	assert.equal(collapsed.size, 0);
	assert.deepEqual([...unrelated].sort(), [...keys].sort());
});

test('幂等：折叠 → 展开 → 再折叠回到全折叠', () => {
	const keys = [A, B, C];
	const collapsed = new Set();

	applyAllSubtaskFold(keys, collapsed);
	assert.equal(getAllSubtaskFoldState(keys, collapsed).allCollapsed, true);

	applyAllSubtaskFold(keys, collapsed);
	assert.equal(collapsed.size, 0);
	assert.equal(getAllSubtaskFoldState(keys, collapsed).allCollapsed, false);

	applyAllSubtaskFold(keys, collapsed);
	assert.equal(getAllSubtaskFoldState(keys, collapsed).allCollapsed, true);
	assert.deepEqual([...collapsed].sort(), [...keys].sort());
});
