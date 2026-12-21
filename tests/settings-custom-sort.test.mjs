import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});

const {
	normalizeTaskListCustomSortDirection,
	normalizeTaskListCustomSortProperty,
	normalizeTaskListSortMode,
} = await jiti.import('../src/settings-normalizers.ts');
const {
	getTaskListCustomSortDirectionOptions,
	isTaskListCustomSortDirection,
} = await jiti.import('../src/settings-options.ts');
const {
	updateTaskListCustomSortDirection,
	updateTaskListCustomSortProperty,
} = await jiti.import('../src/settings-updaters.ts');
const { DEFAULT_SETTINGS } = await jiti.import('../src/settings-types.ts');

function createHost(overrides = {}) {
	return {
		settings: { ...DEFAULT_SETTINGS, ...overrides },
		saveCalls: 0,
		applyCalls: 0,
		async saveSettings() {
			this.saveCalls += 1;
		},
		applySettingsToOpenViews() {
			this.applyCalls += 1;
		},
	};
}

test('normalizeTaskListCustomSortProperty：非字符串 / 空白 / 引号 / 换行 / 超长', () => {
	assert.equal(normalizeTaskListCustomSortProperty(undefined), '');
	assert.equal(normalizeTaskListCustomSortProperty(123), '');
	assert.equal(normalizeTaskListCustomSortProperty({ due: 1 }), '');
	assert.equal(normalizeTaskListCustomSortProperty('   '), '');
	assert.equal(normalizeTaskListCustomSortProperty('  Due  '), 'Due');
	assert.equal(normalizeTaskListCustomSortProperty('"Due"'), 'Due');
	assert.equal(normalizeTaskListCustomSortProperty("'Due'"), 'Due');
	assert.equal(normalizeTaskListCustomSortProperty('Due\n'), 'Due');
	assert.equal(normalizeTaskListCustomSortProperty('A\r\nB'), 'A B');
	assert.equal(normalizeTaskListCustomSortProperty('x'.repeat(100)), 'x'.repeat(100));
	assert.equal(normalizeTaskListCustomSortProperty('x'.repeat(101)), '');
	assert.equal(normalizeTaskListCustomSortProperty('Due(日)'), 'Due(日)');
});

test('normalizeTaskListCustomSortDirection：仅 desc 保留，其余回落 asc', () => {
	assert.equal(normalizeTaskListCustomSortDirection('desc'), 'desc');
	assert.equal(normalizeTaskListCustomSortDirection('asc'), 'asc');
	assert.equal(normalizeTaskListCustomSortDirection('DESC'), 'asc');
	assert.equal(normalizeTaskListCustomSortDirection(1), 'asc');
	assert.equal(normalizeTaskListCustomSortDirection(undefined), 'asc');
});

test('normalizeTaskListSortMode：合法值保留，非法回落默认值', () => {
	assert.equal(normalizeTaskListSortMode('name-desc'), 'name-desc');
	assert.equal(normalizeTaskListSortMode('unknown'), 'created-desc');
	assert.equal(normalizeTaskListSortMode(undefined), DEFAULT_SETTINGS.taskListSortMode);
});

test('方向选项表与守卫', () => {
	const options = getTaskListCustomSortDirectionOptions();
	assert.deepEqual(Object.keys(options), ['asc', 'desc']);
	assert.ok(options.asc.trim().length > 0);
	assert.ok(options.desc.trim().length > 0);

	assert.equal(isTaskListCustomSortDirection('asc'), true);
	assert.equal(isTaskListCustomSortDirection('desc'), true);
	assert.equal(isTaskListCustomSortDirection('DESC'), false);
});

test('updateTaskListCustomSortProperty：归一化 → 相同跳过 → 写入 → 保存 → 广播', async () => {
	const host = createHost();
	await updateTaskListCustomSortProperty(host, '  Due  ');
	assert.equal(host.settings.taskListCustomSortProperty, 'Due');
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);

	await updateTaskListCustomSortProperty(host, 'Due');
	assert.equal(host.saveCalls, 1, '归一化后相同应跳过');
	assert.equal(host.applyCalls, 1);

	await updateTaskListCustomSortProperty(host, '');
	assert.equal(host.settings.taskListCustomSortProperty, '');
	assert.equal(host.saveCalls, 2);
	assert.equal(host.applyCalls, 2);
});

test('updateTaskListCustomSortDirection：合法写入，非法回落 asc，相同跳过', async () => {
	const host = createHost();
	await updateTaskListCustomSortDirection(host, 'desc');
	assert.equal(host.settings.taskListCustomSortDirection, 'desc');
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);

	await updateTaskListCustomSortDirection(host, 'desc');
	assert.equal(host.saveCalls, 1, '相同方向应跳过');

	await updateTaskListCustomSortDirection(host, 'not-a-direction');
	assert.equal(host.settings.taskListCustomSortDirection, 'asc');
	assert.equal(host.saveCalls, 2);
	assert.equal(host.applyCalls, 2);

	await updateTaskListCustomSortDirection(host, 'asc');
	assert.equal(host.saveCalls, 2, '回落后的值与当前相同应跳过');
});
