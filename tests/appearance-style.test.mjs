import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { applyAppearanceStyleClasses } = await jiti.import(
	'../src/views/appearance-style.ts',
);

const APPEARANCE_CLASSES = ['is-glass', 'is-modern', 'is-simple', 'is-morandi', 'is-sage', 'is-nebula', 'is-deepseek'];

function createTarget() {
	const classes = new Set();
	return {
		classes,
		toggleClass(cls, on) {
			if (on) classes.add(cls);
			else classes.delete(cls);
		},
		active() {
			return APPEARANCE_CLASSES.filter((cls) => classes.has(cls));
		},
	};
}

test('八档风格各挂且只挂一个对应的类', () => {
	const expected = new Map([
		['glass', 'is-glass'],
		['modern', 'is-modern'],
		['simple', 'is-simple'],
		['morandi', 'is-morandi'],
		['sage', 'is-sage'],
		['nebula', 'is-nebula'],
		['deepseek', 'is-deepseek'],
	]);
	for (const [style, cls] of expected) {
		const target = createTarget();
		applyAppearanceStyleClasses(target, style);
		assert.deepEqual(target.active(), [cls], `style=${style}`);
	}
});

test('card 基线不挂任何风格类', () => {
	const target = createTarget();
	applyAppearanceStyleClasses(target, 'card');
	assert.deepEqual(target.active(), []);
});

test('连续切换不残留旧类', () => {
	const target = createTarget();
	applyAppearanceStyleClasses(target, 'glass');
	applyAppearanceStyleClasses(target, 'card');
	assert.deepEqual(target.active(), []);
	applyAppearanceStyleClasses(target, 'morandi');
	assert.deepEqual(target.active(), ['is-morandi']);
	applyAppearanceStyleClasses(target, 'simple');
	assert.deepEqual(target.active(), ['is-simple']);
});

test('互斥不变量：任一时刻至多一个风格类', () => {
	const target = createTarget();
	const sequence = ['glass', 'modern', 'simple', 'card', 'morandi', 'sage', 'nebula', 'deepseek', 'modern'];
	for (const style of sequence) {
		applyAppearanceStyleClasses(target, style);
		assert.ok(
			target.active().length <= 1,
			`style=${style} 命中 ${target.active().join(',')}`,
		);
	}
});

// 自定义主题落点（[[Plan-20261229-194827]] S5）：使用带缓存的 jiti 实例，
// 保证被测 applyAppearanceStyleClasses 与 registry 共享同一个单例。
const cachedJiti = createJiti(import.meta.url, { moduleCache: true });
const { applyAppearanceStyleClasses: applyWithRegistry } = await cachedJiti.import(
	'../src/views/appearance-style.ts',
);
const { customThemeRegistry } = await cachedJiti.import(
	'../src/custom-themes/registry.ts',
);

function createDomTarget() {
	const classes = new Set();
	const attrs = new Map();
	return {
		classes,
		attrs,
		toggleClass(cls, on) {
			if (on) classes.add(cls);
			else classes.delete(cls);
		},
		getAttribute(name) {
			return attrs.get(name) ?? null;
		},
		setAttribute(name, value) {
			attrs.set(name, value);
		},
		active() {
			return [...classes].filter((c) => c.startsWith('is-')).sort();
		},
	};
}

test('custom:<id> 挂 is-<base> + is-ctc-<id> + data-ioto-appearance，切回内置档无残留', () => {
	customThemeRegistry.replaceAll([
		{
			manifest: { id: 'oat-paper', base: 'sage', name: 'Oat' },
			compiledCss: '',
			rawJson: '{}',
		},
	]);
	const target = createDomTarget();
	applyWithRegistry(target, 'glass');
	assert.deepEqual(target.active(), ['is-glass']);

	applyWithRegistry(target, 'custom:oat-paper');
	assert.deepEqual(target.active(), ['is-ctc-oat-paper', 'is-sage']);
	assert.equal(target.getAttribute('data-ioto-appearance'), 'custom:oat-paper');

	applyWithRegistry(target, 'simple');
	assert.deepEqual(target.active(), ['is-simple']);
	assert.equal(target.getAttribute('data-ioto-appearance'), 'simple');

	customThemeRegistry.clear();
});
