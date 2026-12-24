import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});

const { DEFAULT_SETTINGS } = await jiti.import('../src/settings-types.ts');
const {
	updateCustomTaskFilterTabs,
	updateHiddenTaskFilterTabs,
} = await jiti.import('../src/settings-updaters.ts');

function createHost(overrides = {}) {
	return {
		settings: structuredClone({ ...DEFAULT_SETTINGS, ...overrides }),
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

function makeConfig(id, label, extra = {}) {
	return {
		id,
		label,
		matchMode: 'all',
		conditions: [{ id: `${id}-0`, fieldType: 'title', operator: 'contains', value: 'a' }],
		...extra,
	};
}

test('DEFAULT_SETTINGS.customTaskFilterTabs 默认为空数组', () => {
	assert.deepEqual(DEFAULT_SETTINGS.customTaskFilterTabs, []);
});

test('写入合法自定义列表只写盘一次、广播一次；重复写 0 次', async () => {
	const host = createHost();
	const configs = [makeConfig('custom:a', 'Alpha')];
	await updateCustomTaskFilterTabs(host, configs);
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);
	assert.equal(host.settings.customTaskFilterTabs.length, 1);
	assert.equal(host.settings.customTaskFilterTabs[0].label, 'Alpha');

	await updateCustomTaskFilterTabs(host, configs);
	await updateCustomTaskFilterTabs(host, [
		// 同一份配置但乱序条件 id 已由 normalize 固定，这里测完全相同的输入
		...configs,
	]);
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);
});

test('删除配置时原子清理 hiddenTaskFilterTabs 中的残留 ID 且只写盘一次', async () => {
	const host = createHost({
		customTaskFilterTabs: [
			makeConfig('custom:a', 'A'),
			makeConfig('custom:b', 'B'),
		],
		hiddenTaskFilterTabs: ['core', 'custom:a', 'custom:b'],
	});
	await updateCustomTaskFilterTabs(host, [makeConfig('custom:b', 'B')]);
	assert.deepEqual(host.settings.customTaskFilterTabs.map((c) => c.id), ['custom:b']);
	assert.deepEqual(host.settings.hiddenTaskFilterTabs, ['core', 'custom:b']);
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);
});

test('updateHiddenTaskFilterTabs 支持合法自定义隐藏 ID、拒绝未知 ID、保护最后一个可见项', async () => {
	const customTabs = [
		makeConfig('custom:a', 'A'),
		makeConfig('custom:b', 'B'),
	];
	const host = createHost({
		customTaskFilterTabs: customTabs,
		hiddenTaskFilterTabs: ['core', 'today', 'incomplete', 'completed', 'all', 'custom:b'],
	});
	await updateHiddenTaskFilterTabs(host, ['custom:a', 'unknown:id', 123, 'core']);
	// 非数组元素 123 被丢弃，合法 custom:a 保留
	assert.deepEqual(host.settings.hiddenTaskFilterTabs, ['core', 'custom:a']);

	const hostOnlyOne = createHost({
		customTaskFilterTabs: [makeConfig('custom:a', 'A')],
		hiddenTaskFilterTabs: ['core', 'today', 'incomplete', 'completed', 'all'],
	});
	await updateHiddenTaskFilterTabs(
		hostOnlyOne,
		['core', 'today', 'incomplete', 'completed', 'all', 'custom:a'],
	);
	// 全部 6 个都隐藏的请求被 normalize 拒绝为 []（全显示）
	assert.deepEqual(hostOnlyOne.settings.hiddenTaskFilterTabs, []);
});

test('updateCustomTaskFilterTabs 输入损坏数据归一化为空列表并清理对应 hidden', async () => {
	const host = createHost({
		customTaskFilterTabs: [makeConfig('custom:a', 'A')],
		hiddenTaskFilterTabs: ['custom:a', 'core'],
	});
	await updateCustomTaskFilterTabs(host, 'not-an-array');
	assert.deepEqual(host.settings.customTaskFilterTabs, []);
	assert.deepEqual(host.settings.hiddenTaskFilterTabs, ['core']);
	assert.equal(host.saveCalls, 1);
});

test('getCustomTaskFilterSummary：AND/OR、exists 不拼值、多条件顺序稳定', async () => {
	globalThis.window = {
		localStorage: { getItem: () => 'zh-cn' },
	};
	const { getCustomTaskFilterSummary } = await jiti.import(
		'../src/ui/settings-tab/custom-filter-summary.ts',
	);
	const summary = getCustomTaskFilterSummary({
		id: 'custom:s',
		label: '摘要',
		matchMode: 'all',
		conditions: [
			{ id: '1', fieldType: 'title', operator: 'contains', value: 'Alpha' },
			{ id: '2', fieldType: 'property', propertyKey: 'Project', operator: 'exists', value: '' },
			{ id: '3', fieldType: 'property', propertyKey: 'Priority', operator: 'notExists', value: '' },
		],
	});
	assert.ok(summary.includes(' 且 '));
	assert.ok(summary.includes('Alpha'));
	assert.ok(!summary.includes('「」'));
	assert.ok(summary.indexOf('Alpha') < summary.indexOf('Project'));

	const orSummary = getCustomTaskFilterSummary({
		id: 'custom:or',
		label: 'OR',
		matchMode: 'any',
		conditions: [
			{ id: '1', fieldType: 'status', operator: 'equals', value: 'todo' },
			{ id: '2', fieldType: 'starred', operator: 'equals', value: 'true' },
		],
	});
	assert.ok(orSummary.includes(' 或 '));
	assert.ok(!orSummary.includes(' 且 '));
});

test('getCustomTaskFilterSummary：嵌套子组括号、单子项展开、多层嵌套与英文半角括号', async () => {
	globalThis.window = {
		localStorage: { getItem: () => 'zh-cn' },
	};
	const { getCustomTaskFilterSummary, truncateCustomFilterSummary } = await jiti.import(
		'../src/ui/settings-tab/custom-filter-summary.ts',
	);

	const rootAll = getCustomTaskFilterSummary({
		id: 'custom:n1',
		label: '嵌套',
		matchMode: 'all',
		conditions: [
			{ id: '1', fieldType: 'status', operator: 'notEquals', value: 'completed' },
			{
				id: 'g1',
				kind: 'group',
				matchMode: 'any',
				conditions: [
					{ id: '2', fieldType: 'property', propertyKey: 'Project', operator: 'contains', value: 'IOTO' },
					{ id: '3', fieldType: 'starred', operator: 'equals', value: 'true' },
				],
			},
		],
	});
	assert.ok(rootAll.includes(' 且 '));
	assert.ok(rootAll.includes('（'));
	assert.ok(rootAll.includes('）'));
	assert.ok(rootAll.includes(' 或 '));
	assert.ok(rootAll.indexOf(' 且 ') < rootAll.indexOf('（'));
	assert.ok(rootAll.indexOf('（') < rootAll.indexOf(' 或 '));

	const singleChild = getCustomTaskFilterSummary({
		id: 'custom:n2',
		label: '单子项',
		matchMode: 'all',
		conditions: [
			{ id: '1', fieldType: 'status', operator: 'equals', value: 'todo' },
			{
				id: 'g1',
				kind: 'group',
				matchMode: 'any',
				conditions: [{ id: '2', fieldType: 'title', operator: 'contains', value: 'Only' }],
			},
		],
	});
	assert.ok(!singleChild.includes('（'));
	assert.ok(!singleChild.includes('）'));

	const deep = getCustomTaskFilterSummary({
		id: 'custom:n3',
		label: '深嵌套',
		matchMode: 'all',
		conditions: [
			{
				id: 'g1',
				kind: 'group',
				matchMode: 'any',
				conditions: [
					{ id: '1', fieldType: 'title', operator: 'contains', value: 'A' },
					{
						id: 'g2',
						kind: 'group',
						matchMode: 'all',
						conditions: [
							{ id: '2', fieldType: 'title', operator: 'contains', value: 'B' },
							{ id: '3', fieldType: 'title', operator: 'contains', value: 'C' },
						],
					},
				],
			},
			{ id: '4', fieldType: 'title', operator: 'contains', value: 'D' },
		],
	});
	assert.ok(deep.includes('）） 且 '));
	const openCount = (deep.match(/（/g) ?? []).length;
	const closeCount = (deep.match(/）/g) ?? []).length;
	assert.equal(openCount, closeCount);
	assert.equal(openCount, 2);

	globalThis.window = {
		localStorage: { getItem: () => 'en' },
	};
	const enSummary = getCustomTaskFilterSummary({
		id: 'custom:n4',
		label: 'EN',
		matchMode: 'all',
		conditions: [
			{ id: '1', fieldType: 'title', operator: 'contains', value: 'Alpha' },
			{
				id: 'g1',
				kind: 'group',
				matchMode: 'any',
				conditions: [
					{ id: '2', fieldType: 'title', operator: 'contains', value: 'B' },
					{ id: '3', fieldType: 'title', operator: 'contains', value: 'C' },
				],
			},
		],
	});
	assert.ok(enSummary.includes('(') && enSummary.includes(')'));
	assert.ok(enSummary.includes(' AND ') && enSummary.includes(' OR '));

	const shortText = '短摘要';
	assert.equal(truncateCustomFilterSummary(shortText), shortText);
	const longText = 'a'.repeat(200);
	const truncated = truncateCustomFilterSummary(longText);
	assert.equal(truncated.length, 121);
	assert.ok(truncated.endsWith('…'));
});

test('updateCustomTaskFilterTabs 保留 projectNames、幂等、仅改作用域也写盘、清空后省略键', async () => {
	const host = createHost();
	const withScope = [makeConfig('custom:a', 'A', { projectNames: ['A', 'B'] })];
	await updateCustomTaskFilterTabs(host, withScope);
	assert.deepEqual(host.settings.customTaskFilterTabs[0].projectNames, ['A', 'B']);
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);

	await updateCustomTaskFilterTabs(host, [
		makeConfig('custom:a', 'A', { projectNames: ['A', 'B'] }),
	]);
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);

	await updateCustomTaskFilterTabs(host, [
		makeConfig('custom:a', 'A', { projectNames: ['B'] }),
	]);
	assert.equal(host.saveCalls, 2);
	assert.equal(host.applyCalls, 2);
	assert.deepEqual(host.settings.customTaskFilterTabs[0].projectNames, ['B']);

	await updateCustomTaskFilterTabs(host, [
		makeConfig('custom:a', 'A', { projectNames: [] }),
	]);
	assert.equal(host.saveCalls, 3);
	assert.ok(!('projectNames' in host.settings.customTaskFilterTabs[0]));
});

test('getCustomTaskFilterScopeSummary：通用标签返回 null，单项目与多项目摘要含名称与数量', async () => {
	globalThis.window = {
		localStorage: { getItem: () => 'en' },
	};
	const { getCustomTaskFilterScopeSummary } = await jiti.import(
		'../src/ui/settings-tab/custom-filter-summary.ts',
	);
	const base = makeConfig('custom:scope', 'Scope');
	assert.equal(getCustomTaskFilterScopeSummary(base), null);
	assert.equal(
		getCustomTaskFilterScopeSummary({ ...base, projectNames: [] }),
		null,
	);

	const one = getCustomTaskFilterScopeSummary({
		...base,
		projectNames: ['IOTO Task Center'],
	});
	assert.ok(one && one.descPrefix.includes('IOTO Task Center'));
	assert.ok(one && one.fullTitle.includes('IOTO Task Center'));

	const many = getCustomTaskFilterScopeSummary({
		...base,
		projectNames: ['P1', 'P2', 'P3'],
	});
	assert.ok(many && many.descPrefix.includes('P1') && many.descPrefix.includes('3'));
	assert.ok(
		many &&
			many.fullTitle.includes('P1') &&
			many.fullTitle.includes('P2') &&
			many.fullTitle.includes('P3'),
	);
});
