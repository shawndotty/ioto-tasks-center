import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 「基于交付物使用条目模板（选中卡）」命令门禁与薄入口单测（[[Plan-20261216-055711]] 阶段 5）。
// 语言要在 import 之前定好：`t()` 现读 window.localStorage 的 language。
globalThis.window = globalThis;
globalThis.localStorage = {
	getItem: (key) => (key === 'language' ? 'en' : null),
};

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { canCreateTaskFromDeliverable, createTaskFromDeliverableFromSelection } =
	await jiti.import('../src/views/ioto-task/task-view-task-commands.ts');

function makeView(overrides = {}) {
	const flushCalls = [];
	const view = {
		file: { path: 'tasks/foo.md' },
		supportsInlineEdit: () => true,
		selectedLine: 3,
		multiAnchor: 3,
		multiLines: new Set(),
		flushInlineEdits: async () => {
			flushCalls.push(true);
		},
		lineAt: () => '- [ ] task',
		...overrides,
	};
	return { view, flushCalls };
}

test('无文件 → 不可用', () => {
	const { view } = makeView({ file: null });
	assert.equal(canCreateTaskFromDeliverable(view), false);
});

test('只读 → 不可用', () => {
	const { view } = makeView({ supportsInlineEdit: () => false });
	assert.equal(canCreateTaskFromDeliverable(view), false);
});

test('无选中 → 不可用', () => {
	const { view } = makeView({ selectedLine: null });
	assert.equal(canCreateTaskFromDeliverable(view), false);
});

test('单选 → 可用', () => {
	const { view } = makeView();
	assert.equal(canCreateTaskFromDeliverable(view), true);
});

test('有效多选 → 不可用', () => {
	const { view } = makeView({
		selectedLine: 3,
		multiAnchor: 3,
		multiLines: new Set([5]),
	});
	assert.equal(canCreateTaskFromDeliverable(view), false);
});

test('锚点失配的失效多选 → 可用（集合作废）', () => {
	const { view } = makeView({
		selectedLine: 7,
		multiAnchor: 3,
		multiLines: new Set([5]),
	});
	assert.equal(canCreateTaskFromDeliverable(view), true);
});

test('薄入口：门禁不满足时直接返回且不调用 flushInlineEdits', async () => {
	for (const overrides of [
		{ file: null },
		{ supportsInlineEdit: () => false },
		{ selectedLine: null },
		{ selectedLine: 3, multiAnchor: 3, multiLines: new Set([5]) },
	]) {
		const { view, flushCalls } = makeView(overrides);
		await createTaskFromDeliverableFromSelection(view);
		assert.equal(flushCalls.length, 0);
	}
});
