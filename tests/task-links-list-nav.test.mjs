/**
 * 相关链接窗口列表滚动数学（[[Plan-20261220-071616]] §6.1）。
 * 纯函数零依赖，jiti 可直导（无 obsidian 依赖，无需 stub）。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { computeListScrollTop } = await jiti.import(
	'../src/ui/task-links-list-nav.ts',
);

test('条目完全在可视范围内 → 返回原 scrollTop', () => {
	assert.equal(computeListScrollTop(0, 300, 120, 40, 80), 120);
});

test('条目在容器上方 → 顶对齐', () => {
	assert.equal(computeListScrollTop(100, 400, 0, 60, 90), -40);
	assert.equal(computeListScrollTop(100, 400, 250, 60, 90), 210);
});

test('条目在容器下方 → 底对齐', () => {
	assert.equal(computeListScrollTop(0, 300, 0, 320, 350), 50);
	assert.equal(computeListScrollTop(0, 300, 400, 720, 750), 850);
});

test('条目高于容器（同时越过上下边）→ 优先顶对齐', () => {
	assert.equal(computeListScrollTop(100, 200, 0, 50, 250), -50);
	assert.equal(computeListScrollTop(100, 200, 80, 90, 230), 70);
});

test('边界贴合 → 不变', () => {
	assert.equal(computeListScrollTop(100, 400, 60, 100, 180), 60);
	assert.equal(computeListScrollTop(100, 400, 60, 320, 400), 60);
	assert.equal(computeListScrollTop(100, 400, 60, 100, 400), 60);
});

test('非零初始 scrollTop 下上下两种偏移都正确累加', () => {
	assert.equal(computeListScrollTop(200, 500, 350, 150, 190), 300);
	assert.equal(computeListScrollTop(200, 500, 350, 520, 560), 410);
});
