/**
 * updateCustomThemesFolder 行为单测（[[Plan-20261229-212336]] S5 / D2）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const STUB = new URL('./stubs/obsidian.mjs', import.meta.url).pathname;
const jiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: { obsidian: STUB },
});

const obs = await jiti.import('./stubs/obsidian.mjs');
const { TFile, TFolder } = obs;
const { updateCustomThemesFolder } = await jiti.import(
	'../src/settings-updaters.ts',
);
const { DEFAULT_CUSTOM_THEMES_FOLDER } = await jiti.import(
	'../src/custom-themes/schema.ts',
);

function createHost(overrides = {}) {
	const calls = [];
	const vaultFiles = new Map();
	const settings = { customThemesFolder: undefined };
	const host = {
		settings,
		async saveSettings() {
			calls.push('save');
		},
		applySettingsToOpenViews() {},
		customThemeLoader: {
			async rescan() {
				calls.push('rescan');
			},
		},
		app: {
			vault: {
				getAbstractFileByPath(path) {
					return vaultFiles.get(path) ?? null;
				},
			},
		},
		...overrides,
	};
	return { host, calls, vaultFiles, settings };
}

test('变更路径：先 saveSettings 后 rescan，各一次，返回新路径', async () => {
	const { host, calls, settings } = createHost();
	const result = await updateCustomThemesFolder(host, ' 2-输出/我的主题/ ');
	assert.deepEqual(result, { ok: true, path: '2-输出/我的主题' });
	assert.equal(settings.customThemesFolder, '2-输出/我的主题');
	assert.deepEqual(calls, ['save', 'rescan']);
});

test('相同有效值早退：不保存不重扫', async () => {
	const { host, calls, settings } = createHost();
	settings.customThemesFolder = '2-输出/我的主题';
	const result = await updateCustomThemesFolder(host, '2-输出/我的主题');
	assert.deepEqual(result, { ok: true, path: '2-输出/我的主题' });
	assert.deepEqual(calls, []);
});

test('非法值不写不存不扫并返回对应 error', async () => {
	const { host, calls, settings } = createHost();
	settings.customThemesFolder = '2-输出/我的主题';
	for (const [value, error] of [
		['/abs', 'absolute'],
		['../x', 'parent'],
		['.', 'root'],
		['.obsidian', 'obsidianDir'],
	]) {
		const result = await updateCustomThemesFolder(host, value);
		assert.deepEqual(result, { ok: false, error }, value);
	}
	assert.equal(settings.customThemesFolder, '2-输出/我的主题');
	assert.deepEqual(calls, []);
});

test('空白提交落入默认路径并落盘/重扫', async () => {
	const { host, calls, settings } = createHost();
	settings.customThemesFolder = '2-输出/我的主题';
	const result = await updateCustomThemesFolder(host, '   ');
	assert.deepEqual(result, { ok: true, path: DEFAULT_CUSTOM_THEMES_FOLDER });
	assert.equal(settings.customThemesFolder, DEFAULT_CUSTOM_THEMES_FOLDER);
	assert.deepEqual(calls, ['save', 'rescan']);
});

test('目标路径已有 TFile → notFolder；TFolder 允许', async () => {
	const { host, calls, settings, vaultFiles } = createHost();
	vaultFiles.set('2-输出/existing.md', new TFile('2-输出/existing.md'));
	let result = await updateCustomThemesFolder(host, '2-输出/existing.md');
	assert.deepEqual(result, { ok: false, error: 'notFolder' });
	assert.equal(settings.customThemesFolder, undefined);
	assert.deepEqual(calls, []);

	vaultFiles.set('2-输出/主题', new TFolder('2-输出/主题'));
	result = await updateCustomThemesFolder(host, '2-输出/主题');
	assert.deepEqual(result, { ok: true, path: '2-输出/主题' });
	assert.deepEqual(calls, ['save', 'rescan']);
});

test('rescan 抛错时向外传播且设置已落盘', async () => {
	const { host, calls, settings } = createHost();
	host.customThemeLoader = {
		async rescan() {
			calls.push('rescan');
			throw new Error('boom');
		},
	};
	await assert.rejects(
		() => updateCustomThemesFolder(host, '2-输出/我的主题'),
		/boom/,
	);
	assert.equal(settings.customThemesFolder, '2-输出/我的主题');
	assert.deepEqual(calls, ['save', 'rescan']);
});
