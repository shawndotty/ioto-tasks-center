/**
 * validateThemeManifest() 纯函数单测（[[Plan-20261229-194827]] S1/S9）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { validateThemeManifest, contrastRatio, parseColor, getThemeDisplayName } =
	await jiti.import('../src/custom-themes/validator.ts');

function validManifest(overrides = {}) {
	return {
		schemaVersion: 1,
		id: 'oat-paper',
		name: { 'zh-cn': '燕麦纸感', en: 'Oat Paper', 'zh-tw': '燕麥紙感' },
		base: 'simple',
		mode: 'auto',
		palette: {
			light: {
				canvas: '#F1ECE3',
				surface: '#FCF9F3',
				row: '#FFFFFF',
				text: '#2E2923',
				textMuted: '#5C5348',
				textFaint: '#6B6154',
				accent: '#8A5A2B',
				textOnAccent: '#FFFFFF',
				badgeInks: {
					model: '#3B6786',
					agent: '#346E4C',
					depends: '#79601B',
					turns: '#4B6680',
					fanout: '#8D534B',
					repeat: '#7B5E3D',
					lite: '#58684A',
					pin: '#855663',
				},
			},
			dark: {
				canvas: '#171512',
				surface: '#201D19',
				row: '#26221D',
				text: '#F4EFE6',
				textMuted: '#C7BDB0',
				textFaint: '#B5AA9C',
				accent: '#D9A66B',
				textOnAccent: '#1C1712',
			},
		},
		geometry: { radius: '12px', doneOpacity: '0.72', motion: '160ms ease-out' },
		effects: { glow: ['radial-gradient(#F1ECE3, transparent)'] },
		tokens: { '--ioto-tv-done-opacity': '0.72' },
		css: '& .ioto-task-view__section-header { font-weight: 600; }',
		...overrides,
	};
}

function fields(result) {
	return result.errors.map((e) => e.field);
}

test('合法样本通过，并保留规范化后的字段', () => {
	const result = validateThemeManifest(validManifest(), 'oat-paper');
	assert.equal(result.ok, true);
	assert.deepEqual(result.errors, []);
	assert.equal(result.manifest.id, 'oat-paper');
	assert.equal(result.manifest.mode, 'auto');
	assert.equal(result.manifest.base, 'simple');
});

test('根节点 / schemaVersion / id 正则 / 撞内置名 / 文件名一致', () => {
	assert.equal(validateThemeManifest(null).ok, false);
	assert.equal(validateThemeManifest([]).ok, false);
	assert.ok(fields(validateThemeManifest(validManifest({ schemaVersion: 2 }))).includes('schemaVersion'));
	assert.ok(fields(validateThemeManifest(validManifest({ id: 'Bad_ID' }))).includes('id'));
	assert.ok(fields(validateThemeManifest(validManifest({ id: 'simple' }))).includes('id'));
	assert.ok(fields(validateThemeManifest(validManifest(), 'other-file')).includes('id'));
});

test('name 至少一处非空译文', () => {
	assert.ok(fields(validateThemeManifest(validManifest({ name: '' }))).includes('name'));
	assert.ok(fields(validateThemeManifest(validManifest({ name: {} }))).includes('name'));
	assert.equal(validateThemeManifest(validManifest({ name: 'Oat' })).ok, true);
});

test('base / mode 白名单；auto 必须同时给 light + dark', () => {
	assert.ok(fields(validateThemeManifest(validManifest({ base: 'unknown' }))).includes('base'));
	assert.ok(fields(validateThemeManifest(validManifest({ mode: 'random' }))).includes('mode'));
	const manifest = validManifest();
	delete manifest.palette.dark;
	assert.ok(fields(validateThemeManifest(manifest)).includes('palette'));
});

test('对比度数值报错并给出修复方向', () => {
	const manifest = validManifest();
	manifest.palette.light.textFaint = '#A8A8A8';
	manifest.palette.light.textOnAccent = '#9B6B3C';
	const result = validateThemeManifest(manifest, 'oat-paper');
	assert.equal(result.ok, false);
	const textFaint = result.errors.find((e) => e.field === 'palette.light.textFaint');
	const onAccent = result.errors.find((e) => e.field === 'palette.light.textOnAccent');
	assert.match(textFaint.message, /\d+\.\d{2}:1 < 4\.5:1/);
	assert.match(onAccent.message, /强调底较暗，建议改用浅色字/);
});

test('canvas 必须不透明；光晕不属于根底色', () => {
	const manifest = validManifest();
	manifest.palette.light.canvas = '#F1ECE380';
	assert.ok(fields(validateThemeManifest(manifest, 'oat-paper')).includes('palette.light.canvas'));
	manifest.palette.light.canvas = 'rgba(241, 236, 227, 0.5)';
	assert.ok(fields(validateThemeManifest(manifest, 'oat-paper')).includes('palette.light.canvas'));
	manifest.palette.light.canvas = 'var(--background-secondary)';
	assert.ok(fields(validateThemeManifest(manifest, 'oat-paper')).includes('palette.light.canvas'));
});

test('tokens 键须在已知变量白名单内', () => {
	const manifest = validManifest({ tokens: { '--ioto-tv-unknown-var': '1px' } });
	assert.ok(fields(validateThemeManifest(manifest, 'oat-paper')).includes('tokens.--ioto-tv-unknown-var'));
	assert.equal(
		validateThemeManifest(validManifest({ tokens: { '--ioto-pq-panel-radius': '8px' } }), 'oat-paper').ok,
		true,
	);
});

test('css 黑名单与 8KB 上限、括号配平', () => {
	assert.ok(fields(validateThemeManifest(validManifest({ css: ':root { --x: 1; }' }))).includes('css'));
	assert.ok(fields(validateThemeManifest(validManifest({ css: 'body { color: red; }' }))).includes('css'));
	assert.ok(fields(validateThemeManifest(validManifest({ css: '@import "a.css";' }))).includes('css'));
	assert.ok(fields(validateThemeManifest(validManifest({ css: 'url(https://x.test/a.png)' }))).includes('css'));
	assert.ok(fields(validateThemeManifest(validManifest({ css: '& .a { color: red;' }))).includes('css'));
	assert.ok(fields(validateThemeManifest(validManifest({ css: 'a'.repeat(8193) }))).includes('css'));
	// id/class 中包含 body 字样不应误伤
	assert.equal(
		validateThemeManifest(validManifest({ css: '& .ioto-task-view__body { font-weight: 600; }' }), 'oat-paper').ok,
		true,
	);
});

test('geometry 禁键与格式校验', () => {
	const m1 = validManifest({ geometry: { cardTextStart: '31px' } });
	assert.ok(fields(validateThemeManifest(m1, 'oat-paper')).includes('geometry.cardTextStart'));
	const m2 = validManifest({ geometry: { cardRowMin: '18px' } });
	assert.ok(fields(validateThemeManifest(m2, 'oat-paper')).includes('geometry.cardRowMin'));
	const m3 = validManifest({ geometry: { radius: '12' } });
	assert.ok(fields(validateThemeManifest(m3, 'oat-paper')).includes('geometry.radius'));
});

test('parseColor / contrastRatio 基础口径', () => {
	assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
	assert.equal(parseColor('#000')?.a, 1);
	assert.ok(Number.isFinite(contrastRatio(parseColor('#000'), parseColor('#fff'))));
	assert.ok(contrastRatio(parseColor('#000'), parseColor('#fff')) > 20);
});

test('getThemeDisplayName 按语言回落', () => {
	const name = { 'zh-cn': '燕麦纸感', en: 'Oat Paper' };
	assert.equal(getThemeDisplayName(name, 'zh-cn', 'oat-paper'), '燕麦纸感');
	assert.equal(getThemeDisplayName(name, 'zh-tw', 'oat-paper'), 'Oat Paper');
	assert.equal(getThemeDisplayName(name, 'en', 'oat-paper'), 'Oat Paper');
	assert.equal(getThemeDisplayName('Plain', 'zh-cn', 'oat-paper'), 'Plain');
});

// S6：对比度兜底按 base 色板 + 后 4 档 warning（不影响 ok）
test('S6 对比度兜底：缺失 surface/row 时按 base 的明暗默认底色核算（deepseek 暗底）', () => {
	const pass = validateThemeManifest(
		{
			schemaVersion: 1,
			id: 'ds-dark',
			name: 'DS Dark',
			base: 'deepseek',
			mode: 'dark',
			palette: { dark: { canvas: '#0A0F1A', text: '#E8ECF4' } },
		},
		'ds-dark',
	);
	assert.equal(pass.ok, true, JSON.stringify(pass.errors));
	assert.ok(pass.warnings.some((w) => w.field === 'base'));

	const fail = validateThemeManifest(
		{
			schemaVersion: 1,
			id: 'ds-dark',
			name: 'DS Dark',
			base: 'deepseek',
			mode: 'dark',
			palette: { dark: { canvas: '#0A0F1A', text: '#22304A' } },
		},
		'ds-dark',
	);
	assert.equal(fail.ok, false);
	assert.ok(fields(fail).includes('palette.dark.text'));
});

test('S6 后 4 档 base 产生警告但 ok 不变；非玻璃基档的 blur/shadow 产生警告', () => {
	for (const base of ['morandi', 'sage', 'nebula', 'deepseek']) {
		const result = validateThemeManifest(validManifest({ base }), 'oat-paper');
		assert.equal(result.ok, true, `${base}: ${JSON.stringify(result.errors)}`);
		assert.ok(result.warnings.some((w) => w.field === 'base' && w.message.includes(base)));
	}
	const withBlur = validateThemeManifest(
		validManifest({ effects: { blur: '12px', shadow: '0 2px 4px rgba(0,0,0,.2)' } }),
		'oat-paper',
	);
	assert.equal(withBlur.ok, true);
	assert.ok(withBlur.warnings.some((w) => w.field === 'effects.blur'));
	assert.ok(withBlur.warnings.some((w) => w.field === 'effects.shadow'));
	const glassBlur = validateThemeManifest(
		validManifest({ base: 'glass', effects: { blur: '12px', shadow: '0 2px 4px rgba(0,0,0,.2)' } }),
		'oat-paper',
	);
	assert.equal(glassBlur.warnings.some((w) => w.field === 'effects.blur'), false);
});
