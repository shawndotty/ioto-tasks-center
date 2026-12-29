/**
 * compileThemeCss / scopeCustomCss 单测（[[Plan-20261229-194827]] S2）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { compileThemeCss, compileAllThemes, scopeCustomCss } = await jiti.import(
	'../src/custom-themes/compiler.ts',
);
const { validateThemeManifest } = await jiti.import(
	'../src/custom-themes/validator.ts',
);

function manifest(overrides = {}) {
	return {
		schemaVersion: 1,
		id: 'oat-paper',
		name: 'Oat Paper',
		base: 'simple',
		mode: 'auto',
		palette: {
			light: {
				canvas: '#F1ECE3',
				surface: '#FCF9F3',
				surfaceAlt: '#F6F1E8',
				row: '#FFFFFF',
				border: '#DDD3C2',
				hairline: '#E8E0D3',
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
		geometry: { radius: '12px', radiusRow: '8px', gap: '6px', scrollPad: '18px' },
		effects: { glow: ['radial-gradient(#F1ECE3, transparent)'], blur: '12px' },
		tokens: { '--ioto-tv-scroll-pad': '20px' },
		css: '& .ioto-task-view__section-header { font-weight: 600; }',
		...overrides,
	};
}

const ROOT = ':is(.ioto-task-view, .ioto-pq-view, .ioto-tasks-center-view, .ioto-pt-view).is-ctc-oat-paper';

test('四类作用域选择器与浅/暗色板均按 §4.4 输出', () => {
	const css = compileThemeCss(manifest());
	assert.ok(css.includes(`${ROOT} {`));
	assert.ok(css.includes(`.theme-light ${ROOT} {`));
	assert.ok(css.includes(`.theme-dark ${ROOT} {`));
	assert.ok(css.includes(`.workspace-leaf-content .view-content:is(.ioto-task-view, .ioto-pq-view, .ioto-tasks-center-view, .ioto-pt-view).is-ctc-oat-paper {`));
	assert.ok(css.includes(`.ioto-task-view:not(.is-glass).is-ctc-oat-paper .ioto-task-view__card-checkbox {`));
	assert.ok(css.includes('[data-task="x"]'));
	assert.ok(css.includes('[data-task="X"]'));
});

test('语义色与几何字段展开到核心 / 跨视图别名', () => {
	const css = compileThemeCss(manifest());
	for (const token of [
		'--background-secondary: #F1ECE3;',
		'--ioto-tv-canvas: #F1ECE3;',
		'--background-primary: #FCF9F3;',
		'--ioto-pq-panel: #FCF9F3;',
		'--ioto-tc-pane-bg: #FCF9F3;',
		'--ioto-tv-bg: #FFFFFF;',
		'--ioto-pq-card: #FFFFFF;',
		'--ioto-tc-row-bg: #FFFFFF;',
		'--ioto-pq-panel-border: 1px solid #DDD3C2;',
		'--ioto-tv-radius: 12px;',
		'--ioto-pq-body-gap: 6px;',
		'--ioto-tv-scroll-pad: 20px;',
		'background-image: radial-gradient(#F1ECE3, transparent);',
		'--ioto-tc-pane-blur: blur(12px);',
	]) {
		assert.ok(css.includes(token), `missing ${token}`);
	}
	assert.equal(css.includes('--ioto-tv-card-text-start'), false);
	assert.equal(css.includes('--ioto-tv-card-row-min'), false);
	assert.equal(css.includes('--ioto-tc-list-bg'), false);
});

test('canvas 不再映射任务列表底，8 档基档编译结果均不含 --ioto-tc-list-bg', () => {
	for (const base of ['simple', 'modern', 'card', 'glass', 'morandi', 'sage', 'nebula', 'deepseek']) {
		const css = compileThemeCss(manifest({ base }));
		assert.equal(css.includes('--ioto-tc-list-bg'), false, `base=${base} 不应输出 --ioto-tc-list-bg`);
		assert.ok(css.includes('--background-secondary: #F1ECE3;'), `base=${base} 缺 --background-secondary`);
		assert.ok(css.includes('--ioto-tv-canvas: #F1ECE3;'), `base=${base} 缺 --ioto-tv-canvas`);
	}
});

test('tokens 可自定义 --ioto-tc-list-bg 且不再被色板层覆盖', () => {
	const css = compileThemeCss(manifest({ tokens: { '--ioto-tc-list-bg': 'transparent' } }));
	const matches = css.match(/--ioto-tc-list-bg\s*:/g) ?? [];
	assert.equal(matches.length, 1);
	assert.ok(css.includes('--ioto-tc-list-bg: transparent;'));
});

test('徽章墨色按 base 前缀映射（前 4 档 + 后 4 档）', () => {
	const expected = {
		simple: '--ioto-tv-ink-model: #3B6786;',
		card: '--ioto-tv-ink-model: #3B6786;',
		modern: '--ioto-tv-ink-model: #3B6786;',
		glass: '--ioto-tv-ink-model: #3B6786;',
		morandi: '--ioto-tv-m-ink-model: #3B6786;',
		sage: '--ioto-tv-s-ink-model: #3B6786;',
		nebula: '--ioto-tv-n-ink-model: #3B6786;',
		deepseek: '--ioto-tv-d-ink-model: #3B6786;',
	};
	for (const [base, token] of Object.entries(expected)) {
		const css = compileThemeCss(manifest({ base }));
		assert.ok(css.includes(token), `base=${base} missing ${token}`);
	}
});

test('编译器不输出布局覆盖属性', () => {
	const css = compileThemeCss(manifest());
	assert.equal(/\boverflow\s*:/.test(css), false);
	assert.equal(/\bpadding\s*:/.test(css), false);
	assert.equal(css.includes('--view-top-spacing-markdown'), false);
});

test('css 逃生口：& 与裸选择器作用域化，@media / @supports 递归', () => {
	const root = ROOT;
	const scoped = scopeCustomCss(
		'& .a, .b { color: red; }\n@media (min-width: 600px) { & .c { color: blue; } }\n@supports (display: grid) { .d { display: grid; } }',
		root,
	);
	assert.ok(scoped.includes(`${root} .a, ${root} .b {`));
	assert.ok(scoped.includes('@media (min-width: 600px) {'));
	assert.ok(scoped.includes(`${root} .c {`));
	assert.ok(scoped.includes('@supports (display: grid) {'));
	assert.ok(scoped.includes(`${root} .d {`));
	assert.equal(scoped.includes(':root'), false);
});

test('示例主题文件可直接通过校验并编译', async () => {
	const { readFileSync } = await import('node:fs');
	const raw = JSON.parse(
		readFileSync(new URL('../../../../0-辅助/IOTO插件主题/oat-paper.json', import.meta.url), 'utf8'),
	);
	const result = validateThemeManifest(raw, 'oat-paper');
	assert.equal(result.ok, true, JSON.stringify(result.errors));
	const css = compileThemeCss(result.manifest);
	assert.ok(css.includes(`${ROOT} {`));
	assert.ok(compileAllThemes([result.manifest]) === css);
});
