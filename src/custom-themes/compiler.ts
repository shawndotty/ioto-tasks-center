/**
 * 自定义主题 Manifest → 作用域化 CSS 编译器（纯函数，零 obsidian 依赖）。
 *
 * 选择器与特异度策略见 [[Research-20261229-193559]] §4.2/§4.4 与
 * [[Plan-20261229-194827]] §2.3/S2。编译器只输出颜色 / 圆角 / 特效类变量，
 * 刻意不输出 `overflow` / `padding` / `--view-top-spacing-markdown` 等布局覆盖。
 */

import {
	BADGE_INK_FIELDS,
	BADGE_INK_PREFIX_BY_BASE,
	CUSTOM_THEME_CLASS_PREFIX,
	type CustomThemeManifest,
	type PaletteColorField,
	type ThemePalette,
} from './schema';

export const THEME_ROOT_SELECTOR_LIST =
	'.ioto-task-view, .ioto-pq-view, .ioto-tasks-center-view, .ioto-pt-view';

function rootSelector(id: string): string {
	return `:is(${THEME_ROOT_SELECTOR_LIST}).${CUSTOM_THEME_CLASS_PREFIX}${id}`;
}

/** 语义色 → CSS 变量映射（§4.2）。 */
const PALETTE_VAR_MAP: Record<PaletteColorField, string[]> = {
	// --ioto-tc-list-bg 故意不映射：任务中心列表在 pane 内，列表底由各 base 基档决定
	// （card 跟随 --background-primary，其余 7 档 transparent）；写 canvas 会在列表底部留白
	// 与卡片圆角后露出更深的画布色，暗色下表现为黑边（Research-20261229-210157 §1.2/§1.3）。
	canvas: ['--background-secondary', '--ioto-tv-canvas'],
	surface: ['--background-primary', '--ioto-tv-surface', '--ioto-pq-panel', '--ioto-tc-pane-bg'],
	surfaceAlt: ['--background-secondary-alt', '--ioto-tv-header', '--ioto-pq-chip-bg'],
	row: ['--ioto-tv-bg', '--ioto-pq-card', '--ioto-tc-row-bg'],
	rowHover: ['--background-modifier-hover', '--ioto-tc-row-hover-bg'],
	border: ['--background-modifier-border', '--ioto-tv-border'],
	hairline: ['--ioto-tv-hairline', '--ioto-tv-line'],
	text: ['--text-normal'],
	textMuted: ['--text-muted'],
	textFaint: ['--text-faint'],
	accent: ['--interactive-accent', '--ioto-tv-accent'],
	accentHover: ['--interactive-accent-hover'],
	textOnAccent: ['--text-on-accent'],
	textSelection: ['--text-selection'],
};

const GEOMETRY_VAR_MAP: Record<string, string[]> = {
	radius: ['--ioto-tv-radius', '--ioto-tv-radius-outer', '--ioto-pq-panel-radius', '--ioto-tc-pane-radius'],
	radiusRow: ['--ioto-tv-radius-row', '--ioto-pq-card-radius', '--ioto-tc-row-radius'],
	radiusInner: ['--ioto-tv-radius-inner', '--ioto-pq-chip-radius', '--ioto-tc-control-radius'],
	radiusPill: ['--ioto-tv-radius-pill', '--ioto-tc-tab-radius'],
	padX: ['--ioto-tv-pad-x'],
	padY: ['--ioto-tv-pad-y'],
	gap: ['--ioto-tv-gap', '--ioto-pq-body-gap', '--ioto-tc-gap'],
	sectionGap: ['--ioto-tv-section-gap'],
	indent: ['--ioto-tv-indent'],
	titleSize: ['--ioto-tv-title-size'],
	doneOpacity: ['--ioto-tv-done-opacity'],
	lineHeight: ['--ioto-pq-line-height', '--ioto-tc-line-height'],
	letterSpacing: ['--ioto-pq-letter-spacing', '--ioto-tc-letter-spacing'],
	motion: ['--ioto-tv-motion', '--ioto-pq-motion', '--ioto-tc-row-motion'],
	scrollPad: ['--ioto-tv-scroll-pad'],
};

function declarations(entries: Array<[string, string]>): string {
	return entries.map(([key, value]) => `\t${key}: ${value};`).join('\n');
}

function paletteDeclarations(
	palette: ThemePalette,
	base: CustomThemeManifest['base'],
): Array<[string, string]> {
	const entries: Array<[string, string]> = [];
	for (const [field, vars] of Object.entries(PALETTE_VAR_MAP)) {
		const value = palette[field as PaletteColorField];
		if (!value) continue;
		for (const name of vars) entries.push([name, value]);
	}
	if (palette.border) {
		entries.push(
			['--ioto-pq-panel-border', `1px solid ${palette.border}`],
			['--ioto-pq-separator', `1px solid ${palette.border}`],
			['--ioto-tc-pane-border', `1px solid ${palette.border}`],
			['--ioto-tc-row-border', `1px solid ${palette.border}`],
		);
	}
	if (palette.hairline) {
		entries.push(['--ioto-pq-separator', `1px solid ${palette.hairline}`]);
	}
	if (palette.canvas) {
		entries.push(['background-color', palette.canvas]);
	}
	const inks = palette.badgeInks;
	if (inks) {
		const prefix = BADGE_INK_PREFIX_BY_BASE[base];
		for (const key of BADGE_INK_FIELDS) {
			const value = inks[key];
			if (value) entries.push([`${prefix}${key}`, value]);
		}
	}
	return entries;
}

function geometryDeclarations(manifest: CustomThemeManifest): Array<[string, string]> {
	const entries: Array<[string, string]> = [];
	const geometry = manifest.geometry ?? {};
	for (const [key, vars] of Object.entries(GEOMETRY_VAR_MAP)) {
		const value = geometry[key as keyof typeof geometry];
		if (!value) continue;
		for (const name of vars) entries.push([name, value]);
	}
	return entries;
}

function effectsDeclarations(manifest: CustomThemeManifest): Array<[string, string]> {
	const entries: Array<[string, string]> = [];
	const effects = manifest.effects ?? {};
	if (Array.isArray(effects.glow) && effects.glow.length > 0) {
		entries.push(['background-image', effects.glow.join(', ')]);
	}
	if (typeof effects.blur === 'string' && effects.blur.trim()) {
		const value = effects.blur.trim();
		entries.push(['--ioto-tv-blur', value]);
		entries.push(['--ioto-tc-pane-blur', /^blur\(/.test(value) ? value : `blur(${value})`]);
	}
	if (typeof effects.shadow === 'string' && effects.shadow.trim()) {
		entries.push(['--ioto-tv-shadow', effects.shadow.trim()]);
	}
	return entries;
}

function auroraRule(manifest: CustomThemeManifest, root: string): string {
	const aurora = manifest.effects?.aurora;
	if (aurora === undefined) return '';
	const selector = `${root}::before`;
	const image = Array.isArray(aurora)
		? aurora.join(', ')
		: typeof aurora === 'string' && aurora.trim()
			? aurora.trim()
			: 'none';
	return `${selector} {\n${declarations([
		['content', '""'],
		['position', 'absolute'],
		['inset', '0'],
		['pointer-events', 'none'],
		['z-index', '0'],
		['background-image', image],
	])}\n}`;
}

/**
 * 作用域化 `css` 逃生口：把 `&` / 裸选择器递归包进 `root`；
 * `@media` / `@supports` 递归处理，杜绝全局选择器污染。
 */
export function scopeCustomCss(css: string, root: string): string {
	const source = css.trim();
	if (!source) return '';
	return scopeBlock(source, root);
}

function splitTopLevel(text: string, sep: string): string[] {
	const parts: string[] = [];
	let current = '';
	let paren = 0;
	let bracket = 0;
	let quote: string | null = null;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (quote) {
			current += ch;
			if (ch === quote && text[i - 1] !== '\\') quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === '(') paren += 1;
		else if (ch === ')') paren -= 1;
		else if (ch === '[') bracket += 1;
		else if (ch === ']') bracket -= 1;
		else if (ch === sep && paren === 0 && bracket === 0) {
			parts.push(current.trim());
			current = '';
			continue;
		}
		current += ch;
	}
	if (current.trim()) parts.push(current.trim());
	return parts;
}

/** 在 `{` / `}` 边界切出顶层规则，不依赖 CSS 解析器。 */
function splitBlocks(text: string): Array<{ prelude: string; body: string | null }> {
	const result: Array<{ prelude: string; body: string | null }> = [];
	let prelude = '';
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (quote) {
			if (ch === quote && text[i - 1] !== '\\') {
				quote = null;
				prelude += ch;
			} else {
				prelude += ch;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			prelude += ch;
			continue;
		}
		if (ch === '{') {
			if (depth === 0) {
				let end = i + 1;
				let innerDepth = 1;
				while (end < text.length && innerDepth > 0) {
					const c = text[end];
					if (c === '{') innerDepth += 1;
					else if (c === '}') innerDepth -= 1;
					end += 1;
				}
				result.push({
					prelude: prelude.trim(),
					body: text.slice(i + 1, end - 1).trim(),
				});
				prelude = '';
				i = end - 1;
				continue;
			}
			depth += 1;
			prelude += ch;
			continue;
		}
		if (ch === '}') {
			depth -= 1;
			prelude += ch;
			continue;
		}
		if (ch === ';' && depth === 0) {
			if (prelude.trim()) result.push({ prelude: prelude.trim(), body: null });
			prelude = '';
			continue;
		}
		prelude += ch;
	}
	if (prelude.trim()) result.push({ prelude: prelude.trim(), body: null });
	return result;
}

function scopeBlock(source: string, root: string): string {
	const blocks = splitBlocks(source);
	const lines: string[] = [];
	for (const { prelude, body } of blocks) {
		if (!prelude) continue;
		if (prelude.startsWith('@')) {
			if (body === null) {
				lines.push(`${prelude};`);
			} else if (/^@(media|supports|layer|container|scope)\b/i.test(prelude)) {
				lines.push(`${prelude} {\n${scopeBlock(body, root)}\n}`);
			} else {
				// @keyframes 等内容不作用域化（选择器是百分比/from/to），原样保留。
				lines.push(`${prelude} {\n${body}\n}`);
			}
			continue;
		}
		if (body === null) continue;
		const selectors = splitTopLevel(prelude, ',').map((selector) => {
			if (selector.includes('&')) {
				return selector.replace(/&/g, root);
			}
			return `${root} ${selector}`;
		});
		// 若块内是嵌套规则（CSS nesting），同样走作用域化；否则保留声明原文。
		const inner = /[{}]/.test(body) ? scopeBlock(body, root) : body;
		lines.push(`${selectors.join(', ')} {\n${inner}\n}`);
	}
	return lines.join('\n');
}

/** 编译单份主题，返回可直接注入 `<style>` 的 CSS 文本。 */
export function compileThemeCss(manifest: CustomThemeManifest): string {
	const root = rootSelector(manifest.id);
	const parts: string[] = [];
	parts.push(`/* IOTO custom theme: ${manifest.id} (base: ${manifest.base}, mode: ${manifest.mode}) */`);

	// (1) 基础令牌层 (0,2,0)：共享几何 / 特效 / tokens / 默认画布实底。
	const baseEntries: Array<[string, string]> = [
		['background-color', manifest.palette.light?.canvas ?? manifest.palette.dark?.canvas ?? 'var(--background-secondary)'],
		...geometryDeclarations(manifest),
		...effectsDeclarations(manifest),
		...Object.entries(manifest.tokens ?? {}),
	];
	parts.push(`${root} {\n${declarations(baseEntries)}\n}`);

	// (2) 色板层 (0,3,0)：压过内置 `.theme-dark :is(...).is-<档>` 覆盖。
	const paletteBlocks: Array<[string, ThemePalette | undefined]> =
		manifest.mode === 'auto'
			? [
					[`.theme-light ${root}`, manifest.palette.light],
					[`.theme-dark ${root}`, manifest.palette.dark],
				]
			: [
					[`.theme-light ${root}`, manifest.palette[manifest.mode]],
					[`.theme-dark ${root}`, manifest.palette[manifest.mode]],
				];
	for (const [selector, palette] of paletteBlocks) {
		if (!palette) continue;
		const entries = paletteDeclarations(palette, manifest.base);
		parts.push(`${selector} {\n${declarations(entries)}\n}`);
	}

	// (3) 画布底色夺回 (0,4,0)：压过核心 `.workspace-split.mod-root .view-content` (0,3,0)。
	parts.push(
		`.workspace-leaf-content .view-content:is(${THEME_ROOT_SELECTOR_LIST}).${CUSTOM_THEME_CLASS_PREFIX}${manifest.id} {\n${declarations([
			['background-color', 'var(--background-secondary)'],
		])}\n}`,
	);

	// (4) 勾选框完整重声明 (0,4,0)：压过基线 `:not(.is-glass)` (0,3,0)。
	const checkboxSelector = `.ioto-task-view:not(.is-glass).${CUSTOM_THEME_CLASS_PREFIX}${manifest.id}`;
	parts.push(
		`${checkboxSelector} .ioto-task-view__card-checkbox {\n${declarations([
			['justify-content', 'center'],
			['width', '18px'],
			['height', '18px'],
			['border', '1.5px solid var(--ioto-tv-border)'],
			['border-radius', '6px'],
			['background', 'var(--ioto-tv-surface)'],
			['color', 'var(--text-muted)'],
		])}\n}`,
		`${checkboxSelector} .ioto-task-view__card-checkbox:hover {\n${declarations([
			['border-color', 'var(--ioto-tv-accent)'],
			['color', 'var(--text-normal)'],
		])}\n}`,
		`${checkboxSelector} .ioto-task-view__card[data-task="x"] .ioto-task-view__card-checkbox,\n${checkboxSelector} .ioto-task-view__card[data-task="X"] .ioto-task-view__card-checkbox {\n${declarations([
			['border-color', 'var(--ioto-tv-accent)'],
			['background', 'var(--ioto-tv-accent)'],
			['color', 'var(--text-on-accent)'],
		])}\n}`,
	);

	// (5) 前 4 档徽章墨色绑定（--ink 由 styles.css 基线补丁给出默认值）。
	if (manifest.base !== 'glass') {
		const prefix = BADGE_INK_PREFIX_BY_BASE[manifest.base];
		const lines = BADGE_INK_FIELDS.map(
			(kind) =>
				`${root} .ioto-task-view__badge[data-kind="${kind}"] { --ink: var(${prefix}${kind}); }`,
		);
		parts.push(lines.join('\n'));
	}

	// (6) aurora ::before 层与 css 逃生口。
	const aurora = auroraRule(manifest, root);
	if (aurora) parts.push(aurora);
	const escaped = scopeCustomCss(manifest.css ?? '', root);
	if (escaped) parts.push(escaped);

	return parts.filter(Boolean).join('\n\n');
}

export function compileAllThemes(manifests: readonly CustomThemeManifest[]): string {
	return manifests.map(compileThemeCss).join('\n\n');
}
