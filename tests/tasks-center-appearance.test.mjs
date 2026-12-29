/**
 * 任务中心外观跟随（[[Plan-20261116-183314]] S1）：
 * `mode × style` 矩阵、类集合、归一化与 updater 早退 / 广播。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});

const {
	applyTasksCenterAppearance,
	resolveTasksCenterAppearanceStyle,
} = await jiti.import('../src/views/appearance-style.ts');

const { normalizeTasksCenterAppearanceMode } = await jiti.import(
	'../src/settings-normalizers.ts',
);

const { normalizeTaskViewAppearanceStyle } = await jiti.import(
	'../src/settings-normalizers.ts',
);

const { isTaskViewAppearanceStyle } = await jiti.import(
	'../src/settings-options.ts',
);

const { updateTasksCenterAppearanceMode } = await jiti.import(
	'../src/settings-updaters.ts',
);

const { DEFAULT_SETTINGS } = await jiti.import('../src/settings-types.ts');

const STYLES = ['glass', 'modern', 'simple', 'card', 'morandi', 'sage', 'nebula', 'deepseek'];
const APPEARANCE_CLASSES = ['is-glass', 'is-modern', 'is-simple', 'is-morandi', 'is-sage', 'is-nebula', 'is-deepseek'];

function createTarget() {
	const classes = new Set();
	return {
		toggleClass(cls, on) {
			if (on) classes.add(cls);
			else classes.delete(cls);
		},
		active() {
			return APPEARANCE_CLASSES.filter((cls) => classes.has(cls));
		},
	};
}

function createHost(mode = 'default') {
	return {
		settings: { ...DEFAULT_SETTINGS, tasksCenterAppearanceMode: mode },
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

test('default × 八档一律返回 null', () => {
	for (const style of STYLES) {
		assert.equal(
			resolveTasksCenterAppearanceStyle('default', style),
			null,
			`style=${style}`,
		);
	}
});

test('follow × 七档返回自身，follow + card 返回 null', () => {
	for (const style of STYLES) {
		const expected = style === 'card' ? null : style;
		assert.equal(
			resolveTasksCenterAppearanceStyle('follow', style),
			expected,
			`style=${style}`,
		);
	}
});

test('applyTasksCenterAppearance：默认 / 跟随 + card 不挂类', () => {
	for (const [mode, style] of [
		['default', 'glass'],
		['default', 'morandi'],
		['follow', 'card'],
	]) {
		const target = createTarget();
		applyTasksCenterAppearance(target, mode, style);
		assert.deepEqual(target.active(), [], `${mode}/${style}`);
	}
});

test('applyTasksCenterAppearance：跟随 + 七档恰挂一个类且切换不残留', () => {
	const target = createTarget();
	for (const style of ['glass', 'modern', 'simple', 'morandi', 'sage', 'nebula', 'deepseek']) {
		applyTasksCenterAppearance(target, 'follow', style);
		assert.deepEqual(target.active(), [`is-${style}`], `style=${style}`);
	}

	applyTasksCenterAppearance(target, 'default', 'glass');
	assert.deepEqual(target.active(), []);
});

test('sage：守卫 / 归一化 / 跟随解析均接纳新档', () => {
	assert.equal(isTaskViewAppearanceStyle('sage'), true);
	assert.equal(normalizeTaskViewAppearanceStyle('sage'), 'sage');
	assert.equal(resolveTasksCenterAppearanceStyle('follow', 'sage'), 'sage');
});

test('nebula：守卫 / 归一化 / 跟随解析均接纳新档', () => {
	assert.equal(isTaskViewAppearanceStyle('nebula'), true);
	assert.equal(normalizeTaskViewAppearanceStyle('nebula'), 'nebula');
	assert.equal(resolveTasksCenterAppearanceStyle('follow', 'nebula'), 'nebula');
});

test('deepseek：守卫 / 归一化 / 跟随解析均接纳新档', () => {
	assert.equal(isTaskViewAppearanceStyle('deepseek'), true);
	assert.equal(normalizeTaskViewAppearanceStyle('deepseek'), 'deepseek');
	assert.equal(resolveTasksCenterAppearanceStyle('follow', 'deepseek'), 'deepseek');
});

test('normalizeTasksCenterAppearanceMode：非法值回落 default', () => {
	assert.equal(normalizeTasksCenterAppearanceMode('default'), 'default');
	assert.equal(normalizeTasksCenterAppearanceMode('follow'), 'follow');
	for (const value of [undefined, null, '', 'glass', 1, {}, []]) {
		assert.equal(
			normalizeTasksCenterAppearanceMode(value),
			'default',
			`value=${String(value)}`,
		);
	}
});

test('updateTasksCenterAppearanceMode：同值早退，不写盘不广播', async () => {
	const host = createHost('default');
	await updateTasksCenterAppearanceMode(host, 'default');
	assert.equal(host.saveCalls, 0);
	assert.equal(host.applyCalls, 0);
});

test('updateTasksCenterAppearanceMode：异值写盘并广播', async () => {
	const host = createHost('default');
	await updateTasksCenterAppearanceMode(host, 'follow');
	assert.equal(host.settings.tasksCenterAppearanceMode, 'follow');
	assert.equal(host.saveCalls, 1);
	assert.equal(host.applyCalls, 1);
});

// 自定义主题档位（[[Plan-20261229-194827]] S3/S5）
const cachedJiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});
const { normalizeTaskViewAppearanceStyle: normalizeWithThemes } = await cachedJiti.import(
	'../src/settings-normalizers.ts',
);
const { resolveTasksCenterAppearanceStyle: resolveWithRegistry } = await cachedJiti.import(
	'../src/views/appearance-style.ts',
);

test('follow × custom:<id> 返回自身，default 仍返回 null', () => {
	assert.equal(resolveWithRegistry('follow', 'custom:oat-paper'), 'custom:oat-paper');
	assert.equal(resolveWithRegistry('default', 'custom:oat-paper'), null);
});

test('normalizeTaskViewAppearanceStyle：已注册自定义档接纳，失效档回落 glass', () => {
	const themes = [{ id: 'oat-paper', base: 'simple', name: 'Oat' }];
	assert.equal(normalizeWithThemes('custom:oat-paper', themes), 'custom:oat-paper');
	assert.equal(normalizeWithThemes('custom:missing', themes), 'glass');
	assert.equal(normalizeWithThemes('custom:oat-paper', []), 'glass');
	assert.equal(normalizeWithThemes('sage', themes), 'sage');
	assert.equal(normalizeWithThemes(undefined, themes), 'glass');
});

// S1：启动期加载不归一化 custom:<id>；就绪后复验才允许回落
const {
	normalizeTaskViewAppearanceStyleOnLoad: normalizeOnLoad,
	revalidateThemeSelection: revalidateSelection,
} = await cachedJiti.import('../src/settings-normalizers.ts');

test('normalizeTaskViewAppearanceStyleOnLoad：custom 原样保留，非法非 custom 回落 glass', () => {
	assert.equal(normalizeOnLoad('custom:oat-paper'), 'custom:oat-paper');
	assert.equal(normalizeOnLoad('glass'), 'glass');
	assert.equal(normalizeOnLoad('unknown-style'), 'glass');
	assert.equal(normalizeOnLoad(undefined), 'glass');
});

test('revalidateThemeSelection：合法保留、失效 custom 标记 fellBack', () => {
	const themes = [{ id: 'oat-paper', base: 'simple', name: 'Oat' }];
	const kept = revalidateSelection('custom:oat-paper', themes);
	assert.deepEqual(kept, { appearanceStyle: 'custom:oat-paper', fellBack: false });
	const reverted = revalidateSelection('custom:missing', themes);
	assert.deepEqual(reverted, { appearanceStyle: 'glass', fellBack: true });
	const builtin = revalidateSelection('sage', []);
	assert.deepEqual(builtin, { appearanceStyle: 'sage', fellBack: false });
});
