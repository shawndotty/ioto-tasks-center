/**
 * 自定义主题 Manifest v1 的纯类型与常量（叶子模块，零运行时依赖）。
 *
 * 约定见 [[Research-20261229-193559]] §4.2/§4.3 与 [[Plan-20261229-194827]] §S0。
 * AI Agent 只需认识这里的语义字段，不必知道内置 8 档各自的历史 `--ioto-tv-*-*` 前缀。
 */

export const BUILTIN_APPEARANCE_STYLES = [
	'glass',
	'modern',
	'simple',
	'card',
	'morandi',
	'sage',
	'nebula',
	'deepseek',
] as const;

export type BuiltinAppearanceStyle = (typeof BUILTIN_APPEARANCE_STYLES)[number];

export const CUSTOM_THEME_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const CUSTOM_THEME_STYLE_PREFIX = 'custom:';
export const CUSTOM_THEME_CLASS_PREFIX = 'is-ctc-';
export const CUSTOM_THEME_STYLE_ID = 'ioto-tc-custom-theme-styles';
export const DEFAULT_CUSTOM_THEMES_FOLDER = '0-辅助/IOTO插件主题';
export const CUSTOM_THEME_SCHEMA_VERSION = 1;
export const CUSTOM_THEME_CSS_MAX_BYTES = 8192;
/** WCAG AA 正文对比度下限。 */
export const CUSTOM_THEME_MIN_CONTRAST = 4.5;

export const PALETTE_COLOR_FIELDS = [
	'canvas',
	'surface',
	'surfaceAlt',
	'row',
	'rowHover',
	'border',
	'hairline',
	'text',
	'textMuted',
	'textFaint',
	'accent',
	'accentHover',
	'textOnAccent',
	'textSelection',
] as const;
export type PaletteColorField = (typeof PALETTE_COLOR_FIELDS)[number];

export const BADGE_INK_FIELDS = [
	'model',
	'agent',
	'depends',
	'turns',
	'fanout',
	'repeat',
	'lite',
	'pin',
] as const;
export type BadgeInkField = (typeof BADGE_INK_FIELDS)[number];

export const GEOMETRY_FIELDS = [
	'radius',
	'radiusRow',
	'radiusInner',
	'radiusPill',
	'padX',
	'padY',
	'gap',
	'sectionGap',
	'indent',
	'titleSize',
	'doneOpacity',
	'lineHeight',
	'letterSpacing',
	'motion',
	'scrollPad',
] as const;
export type GeometryField = (typeof GEOMETRY_FIELDS)[number];

/** 刻意不暴露给语义字段（与 Section 标题/正文左缘、勾选框高度强耦合，继承 base 最安全）。 */
export const FORBIDDEN_GEOMETRY_FIELDS = ['cardTextStart', 'cardRowMin'] as const;

export const EFFECT_FIELDS = ['glow', 'aurora', 'blur', 'shadow'] as const;
export type EffectField = (typeof EFFECT_FIELDS)[number];

export type ThemeName = string | Partial<Record<'zh-cn' | 'en' | 'zh-tw', string>>;
export type ThemePalette = Partial<
	Record<PaletteColorField, string> & { badgeInks: Partial<Record<BadgeInkField, string>> }
>;
export type ThemeGeometry = Partial<Record<GeometryField, string>>;
export type ThemeEffects = Partial<{
	glow: string[];
	aurora: string[] | string | null;
	blur: string | null;
	shadow: string | null;
}>;

export interface CustomThemeManifest {
	schemaVersion: 1;
	id: string;
	name: ThemeName;
	base: BuiltinAppearanceStyle;
	mode: 'auto' | 'light' | 'dark';
	palette: {
		light?: ThemePalette;
		dark?: ThemePalette;
	};
	geometry?: ThemeGeometry;
	effects?: ThemeEffects;
	tokens?: Record<string, string>;
	css?: string;
	/** 声明导出图片时是否出现玻璃降级提示（用于 base: glass 的自定义主题）。 */
	exportGlassDegraded?: boolean;
}

export interface ThemeValidationError {
	field: string;
	message: string;
}

export interface ThemeValidationResult {
	ok: boolean;
	errors: ThemeValidationError[];
	/** 非阻塞提示（不影响 ok）：例如后 4 档 base 仅部分支持、非玻璃基档的 blur/shadow。 */
	warnings: ThemeValidationError[];
	manifest?: CustomThemeManifest;
}

/**
 * 后 4 档 base 的私有令牌未被编译器全覆盖（色板/几何只半生效），
 * 校验时给非阻塞警告（[[Plan-20261229-203621]] S6）。
 */
export const PARTIAL_SUPPORT_BASES: ReadonlySet<BuiltinAppearanceStyle> = new Set([
	'morandi',
	'sage',
	'nebula',
	'deepseek',
]);

/** 内置 8 档在缺 surface/row 时的对比度核算兜底底色（按色板明暗分别取）。 */
export const BASE_DEFAULT_SURFACE_ROW: Record<
	BuiltinAppearanceStyle,
	{ light: { surface: string; row: string }; dark: { surface: string; row: string } }
> = {
	glass: {
		light: { surface: '#FFFFFF', row: '#FFFFFF' },
		dark: { surface: '#1E1E1E', row: '#1E1E1E' },
	},
	modern: {
		light: { surface: '#FFFFFF', row: '#FFFFFF' },
		dark: { surface: '#1E1E1E', row: '#1E1E1E' },
	},
	simple: {
		light: { surface: '#FFFFFF', row: '#FFFFFF' },
		dark: { surface: '#1E1E1E', row: '#1E1E1E' },
	},
	card: {
		light: { surface: '#FFFFFF', row: '#FFFFFF' },
		dark: { surface: '#1E1E1E', row: '#1E1E1E' },
	},
	morandi: {
		light: { surface: '#F3F0EA', row: '#F7F4EF' },
		dark: { surface: '#202023', row: '#252528' },
	},
	sage: {
		light: { surface: '#FDFEFC', row: '#FFFFFF' },
		dark: { surface: '#1B231E', row: '#1E2822' },
	},
	nebula: {
		light: { surface: '#FFFFFF', row: '#FFFFFF' },
		dark: { surface: '#121629', row: '#151A30' },
	},
	deepseek: {
		light: { surface: '#FFFFFF', row: '#FFFFFF' },
		dark: { surface: '#121929', row: '#121929' },
	},
};

/** 编译器内置徽章墨色前缀表（让任意 8 档都能当 base）。 */
export const BADGE_INK_PREFIX_BY_BASE: Record<
	BuiltinAppearanceStyle,
	string
> = {
	card: '--ioto-tv-ink-',
	glass: '--ioto-tv-ink-',
	modern: '--ioto-tv-ink-',
	simple: '--ioto-tv-ink-',
	morandi: '--ioto-tv-m-ink-',
	sage: '--ioto-tv-s-ink-',
	nebula: '--ioto-tv-n-ink-',
	deepseek: '--ioto-tv-d-ink-',
};

/** `tokens` 允许覆盖的核心变量白名单（与 styles.css 主题根块接管的一批一致）。 */
export const CORE_THEME_VARIABLES = [
	'--background-primary',
	'--background-secondary',
	'--background-secondary-alt',
	'--background-modifier-hover',
	'--background-modifier-border',
	'--text-normal',
	'--text-muted',
	'--text-faint',
	'--text-on-accent',
	'--text-selection',
	'--interactive-accent',
	'--interactive-accent-hover',
] as const;

/**
 * `tokens` 的已知变量白名单（取自 styles.css 实测的 206 个 `--ioto-tv-*` /
 * `--ioto-pq-*` / `--ioto-tc-*` 加上 `--ioto-tv-ink-*` 基线别名与核心变量）。
 */
export const KNOWN_THEME_VARIABLES: ReadonlySet<string> = new Set(
	`${
		'--ioto-pq-body-gap --ioto-pq-card --ioto-pq-card-border --ioto-pq-card-hover-border --ioto-pq-card-hover-shadow --ioto-pq-card-pad --ioto-pq-card-radius --ioto-pq-card-shadow --ioto-pq-chip-bg --ioto-pq-chip-border --ioto-pq-chip-pad --ioto-pq-chip-radius --ioto-pq-control-h --ioto-pq-frame-gap --ioto-pq-grid-gap --ioto-pq-letter-spacing --ioto-pq-line-height --ioto-pq-list-gap --ioto-pq-list-pad --ioto-pq-motion --ioto-pq-pad --ioto-pq-pad-bottom --ioto-pq-panel --ioto-pq-panel-border --ioto-pq-panel-radius --ioto-pq-panel-shadow --ioto-pq-separator ' +
		'--ioto-tc-batch-bg --ioto-tc-batch-border --ioto-tc-batch-radius --ioto-tc-button-bg --ioto-tc-button-border --ioto-tc-button-color --ioto-tc-control-radius --ioto-tc-gap --ioto-tc-group-bg --ioto-tc-group-btn-bg --ioto-tc-letter-spacing --ioto-tc-line-height --ioto-tc-list-bg --ioto-tc-pad --ioto-tc-pane-bg --ioto-tc-pane-blur --ioto-tc-pane-border --ioto-tc-pane-pad --ioto-tc-pane-radius --ioto-tc-pane-shadow --ioto-tc-project-bg --ioto-tc-project-border --ioto-tc-project-radius --ioto-tc-row-active-bg --ioto-tc-row-bg --ioto-tc-row-border --ioto-tc-row-drop-bg --ioto-tc-row-drop-border --ioto-tc-row-hover-bg --ioto-tc-row-motion --ioto-tc-row-pad-y --ioto-tc-row-radius --ioto-tc-row-selected-bg --ioto-tc-row-selected-shadow --ioto-tc-small-control-radius --ioto-tc-tab-bg --ioto-tc-tab-border --ioto-tc-tab-radius ' +
		'--ioto-tv-accent --ioto-tv-bg --ioto-tv-bg-done --ioto-tv-blur --ioto-tv-border --ioto-tv-canvas --ioto-tv-card-pad-start --ioto-tv-card-row-min --ioto-tv-card-text-start --ioto-tv-cont-fold-size --ioto-tv-d-band --ioto-tv-d-border --ioto-tv-d-border-strong --ioto-tv-d-brand --ioto-tv-d-canvas --ioto-tv-d-card-hover-border --ioto-tv-d-card-selected-bar --ioto-tv-d-card-selected-bg --ioto-tv-d-card-selected-border --ioto-tv-d-card-selected-ring --ioto-tv-d-edit-ring --ioto-tv-d-hairline --ioto-tv-d-ink-agent --ioto-tv-d-ink-depends --ioto-tv-d-ink-fanout --ioto-tv-d-ink-lite --ioto-tv-d-ink-model --ioto-tv-d-ink-pin --ioto-tv-d-ink-repeat --ioto-tv-d-ink-turns --ioto-tv-d-input-bg --ioto-tv-d-line --ioto-tv-d-motion --ioto-tv-d-panel-bg --ioto-tv-d-panel-border --ioto-tv-d-pill-bg --ioto-tv-d-pill-border --ioto-tv-d-pill-hover-bg --ioto-tv-d-pill-ink --ioto-tv-d-placeholder --ioto-tv-d-pq-hover-shadow --ioto-tv-d-row --ioto-tv-d-row-done --ioto-tv-d-row-hover --ioto-tv-d-shadow --ioto-tv-d-title --ioto-tv-d-toggle-bg --ioto-tv-d-track --ioto-tv-done --ioto-tv-done-opacity --ioto-tv-elev-1 --ioto-tv-elev-2 --ioto-tv-gap --ioto-tv-glass-bg --ioto-tv-glass-border --ioto-tv-glass-card --ioto-tv-glass-highlight --ioto-tv-grip-size --ioto-tv-hairline --ioto-tv-header --ioto-tv-indent --ioto-tv-line ' +
		'--ioto-tv-m-band --ioto-tv-m-border --ioto-tv-m-hover --ioto-tv-m-ink-agent --ioto-tv-m-ink-depends --ioto-tv-m-ink-fanout --ioto-tv-m-ink-lite --ioto-tv-m-ink-model --ioto-tv-m-ink-pin --ioto-tv-m-ink-repeat --ioto-tv-m-ink-turns --ioto-tv-m-line --ioto-tv-m-motion --ioto-tv-m-row --ioto-tv-m-track --ioto-tv-motion --ioto-tv-n-band --ioto-tv-n-border --ioto-tv-n-border-strong --ioto-tv-n-canvas --ioto-tv-n-danger --ioto-tv-n-edge --ioto-tv-n-glow-a --ioto-tv-n-glow-b --ioto-tv-n-hairline --ioto-tv-n-ink-agent --ioto-tv-n-ink-depends --ioto-tv-n-ink-fanout --ioto-tv-n-ink-lite --ioto-tv-n-ink-model --ioto-tv-n-ink-pin --ioto-tv-n-ink-repeat --ioto-tv-n-ink-turns --ioto-tv-n-line --ioto-tv-n-motion --ioto-tv-n-pill --ioto-tv-n-pill-ink --ioto-tv-n-row --ioto-tv-n-row-done --ioto-tv-n-row-hover --ioto-tv-n-surface --ioto-tv-n-track --ioto-tv-pad-x --ioto-tv-pad-y --ioto-tv-radius --ioto-tv-radius-inner --ioto-tv-radius-outer --ioto-tv-radius-pill --ioto-tv-radius-row ' +
		'--ioto-tv-s-band --ioto-tv-s-border --ioto-tv-s-border-strong --ioto-tv-s-canvas --ioto-tv-s-glow-a --ioto-tv-s-glow-b --ioto-tv-s-hairline --ioto-tv-s-ink-agent --ioto-tv-s-ink-depends --ioto-tv-s-ink-fanout --ioto-tv-s-ink-lite --ioto-tv-s-ink-model --ioto-tv-s-ink-pin --ioto-tv-s-ink-repeat --ioto-tv-s-ink-turns --ioto-tv-s-line --ioto-tv-s-motion --ioto-tv-s-row --ioto-tv-s-row-done --ioto-tv-s-row-hover --ioto-tv-s-surface --ioto-tv-s-track --ioto-tv-saturate --ioto-tv-scroll-pad --ioto-tv-section-gap --ioto-tv-shadow --ioto-tv-sub-fold-size --ioto-tv-surface --ioto-tv-title-size --ioto-tv-warm ' +
		'--ioto-tv-ink-model --ioto-tv-ink-agent --ioto-tv-ink-depends --ioto-tv-ink-turns --ioto-tv-ink-fanout --ioto-tv-ink-repeat --ioto-tv-ink-lite --ioto-tv-ink-pin '
	}${
		CORE_THEME_VARIABLES.join(' ')
	}`.trim().split(/\s+/),
);

/** `css` 逃生口禁用的全局选择器 / 关键字（不区分大小写）。 */
export const FORBIDDEN_CSS_TOKENS = [
	':root',
	'body',
	'html',
	'@import',
	'url(http',
	'@font-face',
] as const;

export function isBuiltinAppearanceStyle(
	value: unknown,
): value is BuiltinAppearanceStyle {
	return (
		typeof value === 'string' &&
		(BUILTIN_APPEARANCE_STYLES as readonly string[]).includes(value)
	);
}

export function isCustomThemeStyle(
	value: unknown,
): value is `custom:${string}` {
	return (
		typeof value === 'string' &&
		value.startsWith(CUSTOM_THEME_STYLE_PREFIX) &&
		value.length > CUSTOM_THEME_STYLE_PREFIX.length
	);
}

export function customStyleId(value: string): string | null {
	return isCustomThemeStyle(value)
		? value.slice(CUSTOM_THEME_STYLE_PREFIX.length)
		: null;
}

export function customStyleOf(id: string): `custom:${string}` {
	return `${CUSTOM_THEME_STYLE_PREFIX}${id}`;
}
