/**
 * 自定义主题 Manifest v1 校验器（纯函数，零 obsidian 依赖）。
 *
 * 硬拒绝 + 逐条错误清单：不合法的主题不注入 `<style>`、不进下拉/菜单。
 * 见 [[Research-20261229-193559]] §4.3/§4.6 与 [[Plan-20261229-194827]] S1/S9。
 */

import {
	BADGE_INK_FIELDS,
	BASE_DEFAULT_SURFACE_ROW,
	BUILTIN_APPEARANCE_STYLES,
	CUSTOM_THEME_CSS_MAX_BYTES,
	CUSTOM_THEME_ID_RE,
	CUSTOM_THEME_MIN_CONTRAST,
	CUSTOM_THEME_SCHEMA_VERSION,
	FORBIDDEN_GEOMETRY_FIELDS,
	GEOMETRY_FIELDS,
	KNOWN_THEME_VARIABLES,
	PALETTE_COLOR_FIELDS,
	PARTIAL_SUPPORT_BASES,
	type BadgeInkField,
	type BuiltinAppearanceStyle,
	type CustomThemeManifest,
	type GeometryField,
	type PaletteColorField,
	type ThemeEffects,
	type ThemeGeometry,
	type ThemeName,
	type ThemePalette,
	type ThemeValidationError,
	type ThemeValidationResult,
} from './schema';

interface Rgba {
	r: number;
	g: number;
	b: number;
	a: number;
}

const HEX_RE = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE =
	/^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*(\d*\.?\d+%?))?\s*\)$/i;
const HSL_RE =
	/^hsla?\(\s*(-?\d*\.?\d+)(?:deg)?\s*[,\s]\s*(\d*\.?\d+)%\s*[,\s]\s*(\d*\.?\d+)%(?:\s*[,/]\s*(\d*\.?\d+%?))?\s*\)$/i;
const COLOR_MIX_RE = /^color-mix\(/i;
const VAR_RE = /^var\(--[a-z0-9-]+\)$/i;
const LENGTH_RE = /^-?\d*\.?\d+(px|em|rem|%)$/;
const TIME_RE = /^\d*\.?\d+(ms|s)$/;
const EASING_RE =
	/^(ease|linear|ease-in|ease-out|ease-in-out|cubic-bezier\(\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*\))$/;
const NUMBER_RE = /^-?\d*\.?\d+$/;
const TOKEN_VALUE_FORBIDDEN = /[;{}@]|url\(http/i;

/** 解析字面色；无法解析（如 color-mix / var）返回 null。 */
export function parseColor(value: string): Rgba | null {
	const text = value.trim();
	const hex = HEX_RE.exec(text);
	if (hex) {
		const digits = hex[1] ?? '';
		if (digits.length === 3 || digits.length === 4) {
			const [r, g, b, a] = [...digits].map((c) => parseInt(c + c, 16)) as [number, number, number, number?];
			return { r, g, b, a: a === undefined ? 1 : a / 255 };
		}
		const r = parseInt(digits.slice(0, 2), 16);
		const g = parseInt(digits.slice(2, 4), 16);
		const b = parseInt(digits.slice(4, 6), 16);
		const a = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1;
		return { r, g, b, a };
	}

	const rgb = RGB_RE.exec(text);
	if (rgb) {
		const r = Number(rgb[1]);
		const g = Number(rgb[2]);
		const b = Number(rgb[3]);
		if (r > 255 || g > 255 || b > 255) return null;
		return { r, g, b, a: parseAlpha(rgb[4]) };
	}

	const hsl = HSL_RE.exec(text);
	if (hsl) {
		const h = ((Number(hsl[1]) % 360) + 360) % 360;
		const s = Math.min(100, Math.max(0, Number(hsl[2]))) / 100;
		const l = Math.min(100, Math.max(0, Number(hsl[3]))) / 100;
		const c = (1 - Math.abs(2 * l - 1)) * s;
		const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
		const m = l - c / 2;
		const [r1, g1, b1] =
			h < 60 ? [c, x, 0] :
			h < 120 ? [x, c, 0] :
			h < 180 ? [0, c, x] :
			h < 240 ? [0, x, c] :
			h < 300 ? [x, 0, c] : [c, 0, x];
		return {
			r: Math.round((r1 + m) * 255),
			g: Math.round((g1 + m) * 255),
			b: Math.round((b1 + m) * 255),
			a: parseAlpha(hsl[4]),
		};
	}

	return null;
}

function parseAlpha(raw: string | undefined): number {
	if (raw === undefined) return 1;
	if (raw.endsWith('%')) return Math.min(1, Math.max(0, Number(raw.slice(0, -1)) / 100));
	return Math.min(1, Math.max(0, Number(raw)));
}

function relativeLuminance(color: Rgba): number {
	const linear = (channel: number): number => {
		const value = channel / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

/** 前景按 alpha 合成到不透明背景上后的 sRGB 相对亮度对比度。 */
export function contrastRatio(foreground: Rgba, background: Rgba): number {
	const fg = composite(foreground, background);
	const bg = { ...background, a: 1 };
	const l1 = relativeLuminance(fg);
	const l2 = relativeLuminance(bg);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function composite(fg: Rgba, bg: Rgba): Rgba {
	if (fg.a >= 0.999) return { ...fg, a: 1 };
	return {
		r: fg.r * fg.a + bg.r * (1 - fg.a),
		g: fg.g * fg.a + bg.g * (1 - fg.a),
		b: fg.b * fg.a + bg.b * (1 - fg.a),
		a: 1,
	};
}

/** 将 ink 以 14% 混入底色（与徽章浅底深字的实际染底一致）。 */
export function tintBackground(ink: Rgba, base: Rgba): Rgba {
	return composite({ ...ink, a: 0.14 }, base);
}

function asColor(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isColorSyntax(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const text = value.trim();
	if (!text) return false;
	return (
		HEX_RE.test(text) ||
		RGB_RE.test(text) ||
		HSL_RE.test(text) ||
		COLOR_MIX_RE.test(text) ||
		VAR_RE.test(text)
	);
}

/** canvas 必须是不透明色（导出图片只解析不透明 background-color）。 */
function isOpaqueCanvasColor(value: string): boolean {
	const text = value.trim();
	if (/transparent/i.test(text)) return false;
	if (VAR_RE.test(text)) return false;
	const parsed = parseColor(text);
	if (parsed) return parsed.a >= 0.999;
	if (COLOR_MIX_RE.test(text)) {
		return !/\btransparent\b/i.test(text);
	}
	return false;
}

function hasBalancedPairs(text: string, open: string, close: string): boolean {
	let depth = 0;
	for (const ch of text) {
		if (ch === open) depth += 1;
		else if (ch === close) {
			depth -= 1;
			if (depth < 0) return false;
		}
	}
	return depth === 0;
}

const FORBIDDEN_CSS_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
	{ label: ':root', re: /:root\b/i },
	{ label: 'body', re: /(^|[^\w-])body\b/i },
	{ label: 'html', re: /(^|[^\w-])html\b/i },
	{ label: '@import', re: /@import\b/i },
	{ label: 'url(http', re: /url\(\s*['"]?https?:/i },
	{ label: '@font-face', re: /@font-face\b/i },
];

function checkCssTokenSafety(
	value: string,
	field: string,
	errors: ThemeValidationError[],
): void {
	for (const { label, re } of FORBIDDEN_CSS_PATTERNS) {
		if (re.test(value)) {
			errors.push({ field, message: `禁止使用全局选择器 / 关键字 "${label}"` });
		}
	}
	if (!hasBalancedPairs(value, '(', ')')) {
		errors.push({ field, message: '括号不配平' });
	}
}

function validateName(
	name: unknown,
	errors: ThemeValidationError[],
): ThemeName | undefined {
	if (typeof name === 'string') {
		if (!name.trim()) {
			errors.push({ field: 'name', message: '名称不能为空' });
		}
		return name;
	}
	if (!isPlainObject(name)) {
		errors.push({ field: 'name', message: 'name 必须是字符串或多语言对象' });
		return undefined;
	}
	const allowed = new Set(['zh-cn', 'en', 'zh-tw']);
	let hasValue = false;
	for (const [key, value] of Object.entries(name)) {
		if (!allowed.has(key)) {
			errors.push({ field: `name.${key}`, message: '不支持的语言键' });
			continue;
		}
		if (typeof value !== 'string') {
			errors.push({ field: `name.${key}`, message: '译文必须是字符串' });
			continue;
		}
		if (value.trim()) hasValue = true;
	}
	if (!hasValue) {
		errors.push({ field: 'name', message: '至少提供一处非空译文' });
	}
	return name;
}

function validatePaletteEntry(
	palette: unknown,
	path: 'palette.light' | 'palette.dark',
	base: BuiltinAppearanceStyle,
	errors: ThemeValidationError[],
): ThemePalette | undefined {
	if (!isPlainObject(palette)) {
		errors.push({ field: path, message: '色板必须是对象' });
		return undefined;
	}

	const colorFields = new Set<string>(PALETTE_COLOR_FIELDS);
	const output: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(palette)) {
		const field = `${path}.${key}`;
		if (key === 'badgeInks') {
			if (!isPlainObject(value)) {
				errors.push({ field, message: 'badgeInks 必须是对象' });
				continue;
			}
			const inks: Record<string, string> = {};
			for (const [inkKey, inkValue] of Object.entries(value)) {
				const inkField = `${field}.${inkKey}`;
				if (!(BADGE_INK_FIELDS as readonly string[]).includes(inkKey)) {
					errors.push({ field: inkField, message: '未知的徽章墨色字段' });
					continue;
				}
				if (!isColorSyntax(inkValue)) {
					errors.push({ field: inkField, message: '色值格式不合法' });
					continue;
				}
				inks[inkKey] = inkValue.trim();
			}
			output[key] = inks;
			continue;
		}
		if (!colorFields.has(key)) {
			errors.push({ field, message: '未知的语义色字段' });
			continue;
		}
		if (!isColorSyntax(value)) {
			errors.push({ field, message: '色值只允许 #hex / rgb() / hsl() / color-mix() / var()' });
			continue;
		}
		const color = value.trim();
		if (key === 'canvas' && !isOpaqueCanvasColor(color)) {
			errors.push({
				field,
				message: 'canvas 必须是不透明实色（导出图片只解析不透明 background-color；光晕请走 effects.glow）',
			});
		}
		output[key] = color;
	}

	// WCAG AA 字面色对比度核算（只核算可解析的字面色；color-mix / var 由作者自行保证）。
	// 缺失 surface/row 时按 base 对应明暗的默认底色兜底（不再硬编码 #FFFFFF）。
	const defaults = BASE_DEFAULT_SURFACE_ROW[base][path === 'palette.light' ? 'light' : 'dark'];
	const bgColor = parseColor(asColor(output.surface) ?? defaults.surface);
	const rowColor = parseColor(
		asColor(output.row) ?? asColor(output.surface) ?? defaults.row,
	);
	const bgPairs: Array<{ key: PaletteColorField; label: string }> = [
		{ key: 'text', label: '主文字' },
		{ key: 'textMuted', label: '次文字' },
		{ key: 'textFaint', label: '弱文字' },
	];
	for (const { key, label } of bgPairs) {
		const value = output[key];
		if (typeof value !== 'string') continue;
		const fg = parseColor(value);
		if (!fg) continue;
		for (const [bgName, bg] of [['surface', bgColor], ['row', rowColor]] as const) {
			if (!bg) continue;
			const ratio = contrastRatio(fg, bg);
			if (ratio < CUSTOM_THEME_MIN_CONTRAST) {
				errors.push({
					field: `${path}.${key}`,
					message: `${label}对 ${bgName} 对比度 ${ratio.toFixed(2)}:1 < 4.5:1，建议加深文字或提亮底色`,
				});
			}
		}
	}

	const accent = parseColor(asColor(output.accent) ?? '');
	const onAccent = parseColor(asColor(output.textOnAccent) ?? '');
	if (accent && onAccent) {
		const ratio = contrastRatio(onAccent, accent);
		if (ratio < CUSTOM_THEME_MIN_CONTRAST) {
			const direction =
				relativeLuminance(accent) > 0.18
					? '强调底较亮，建议改用深墨字'
					: '强调底较暗，建议改用浅色字';
			errors.push({
				field: `${path}.textOnAccent`,
				message: `textOnAccent 对 accent 对比度 ${ratio.toFixed(2)}:1 < 4.5:1（${direction}）`,
			});
		}
	}

	const badgeInks = output.badgeInks as Record<string, string> | undefined;
	if (badgeInks && rowColor) {
		for (const [inkKey, inkValue] of Object.entries(badgeInks)) {
			const ink = parseColor(inkValue);
			if (!ink) continue;
			const ratio = contrastRatio(ink, tintBackground(ink, rowColor));
			if (ratio < CUSTOM_THEME_MIN_CONTRAST) {
				errors.push({
					field: `${path}.badgeInks.${inkKey}`,
					message: `徽章墨色对 14% 染底仅 ${ratio.toFixed(2)}:1 < 4.5:1，建议改更深的墨色`,
				});
			}
		}
	}

	return output;
}

function validateGeometry(
	value: unknown,
	errors: ThemeValidationError[],
): ThemeGeometry | undefined {
	if (value === undefined) return undefined;
	if (!isPlainObject(value)) {
		errors.push({ field: 'geometry', message: 'geometry 必须是对象' });
		return undefined;
	}
	const allowed = new Set<string>(GEOMETRY_FIELDS);
	const output: Record<string, string> = {};
	for (const [key, item] of Object.entries(value)) {
		const field = `geometry.${key}`;
		if ((FORBIDDEN_GEOMETRY_FIELDS as readonly string[]).includes(key)) {
			errors.push({
				field,
				message: `${key} 刻意继承 base（与 Section 左缘算式/勾选框高度强耦合），请改走 tokens`,
			});
			continue;
		}
		if (!allowed.has(key)) {
			errors.push({ field, message: '未知的几何字段' });
			continue;
		}
		if (typeof item !== 'string' || !isValidGeometryValue(key as GeometryField, item)) {
			errors.push({ field, message: '几何值格式不合法' });
			continue;
		}
		output[key] = item;
	}
	return output;
}

function isValidGeometryValue(key: GeometryField, value: string): boolean {
	const text = value.trim();
	if (key === 'doneOpacity') return NUMBER_RE.test(text) && Number(text) >= 0 && Number(text) <= 1;
	if (key === 'lineHeight') return NUMBER_RE.test(text) || LENGTH_RE.test(text) || text === 'normal';
	if (key === 'motion') {
		return (
			TIME_RE.test(text) ||
			EASING_RE.test(text) ||
			/^\d*\.?\d+(ms|s)\s+(ease|linear|ease-in|ease-out|ease-in-out|cubic-bezier\([^)]+\))$/.test(text)
		);
	}
	return LENGTH_RE.test(text);
}

function validateEffects(
	value: unknown,
	errors: ThemeValidationError[],
): ThemeEffects | undefined {
	if (value === undefined) return undefined;
	if (!isPlainObject(value)) {
		errors.push({ field: 'effects', message: 'effects 必须是对象' });
		return undefined;
	}
	const allowed = new Set(['glow', 'aurora', 'blur', 'shadow']);
	const output: Record<string, unknown> = {};
	for (const [key, item] of Object.entries(value)) {
		const field = `effects.${key}`;
		if (!allowed.has(key)) {
			errors.push({ field, message: '未知的特效字段' });
			continue;
		}
		if (key === 'glow') {
			if (item === null) continue;
			if (!Array.isArray(item) || item.some((entry) => typeof entry !== 'string')) {
				errors.push({ field, message: 'glow 必须是渐变字符串数组' });
				continue;
			}
			for (const entry of item) checkCssTokenSafety(entry as string, field, errors);
			output[key] = item;
			continue;
		}
		if (key === 'aurora' && Array.isArray(item)) {
			if (item.some((entry) => typeof entry !== 'string')) {
				errors.push({ field, message: 'aurora 必须是字符串或字符串数组' });
				continue;
			}
			for (const entry of item) checkCssTokenSafety(entry as string, field, errors);
			output[key] = item;
			continue;
		}
		if (item === null) {
			output[key] = null;
			continue;
		}
		if (typeof item !== 'string') {
			errors.push({ field, message: '特效值必须是字符串或 null' });
			continue;
		}
		checkCssTokenSafety(item, field, errors);
		output[key] = item;
	}
	return output;
}

function validateTokens(
	value: unknown,
	errors: ThemeValidationError[],
): Record<string, string> | undefined {
	if (value === undefined) return undefined;
	if (!isPlainObject(value)) {
		errors.push({ field: 'tokens', message: 'tokens 必须是对象' });
		return undefined;
	}
	const output: Record<string, string> = {};
	for (const [key, item] of Object.entries(value)) {
		const field = `tokens.${key}`;
		if (!key.startsWith('--') || !KNOWN_THEME_VARIABLES.has(key)) {
			errors.push({ field, message: '未知 CSS 变量（不在已知令牌白名单内）' });
			continue;
		}
		if (typeof item !== 'string' || !item.trim() || TOKEN_VALUE_FORBIDDEN.test(item)) {
			errors.push({ field, message: '变量值不合法' });
			continue;
		}
		output[key] = item.trim();
	}
	return output;
}

function validateCss(
	value: unknown,
	errors: ThemeValidationError[],
): string | undefined {
	if (value === undefined || value === '') return undefined;
	if (typeof value !== 'string') {
		errors.push({ field: 'css', message: 'css 必须是字符串' });
		return undefined;
	}
	const bytes = new TextEncoder().encode(value).length;
	if (bytes > CUSTOM_THEME_CSS_MAX_BYTES) {
		errors.push({
			field: 'css',
			message: `css 超过 ${CUSTOM_THEME_CSS_MAX_BYTES} 字节上限（当前 ${bytes}）`,
		});
	}
	checkCssTokenSafety(value, 'css', errors);
	if (value.trim() && !hasBalancedPairs(value, '{', '}')) {
		errors.push({ field: 'css', message: '花括号不配平' });
	}
	return value;
}

/**
 * 校验一份主题清单。
 * `expectedId` 由 loader 传入文件名（不含 .json），用于核对 id 与文件名一致。
 */
export function validateThemeManifest(
	raw: unknown,
	expectedId?: string,
): ThemeValidationResult {
	const errors: ThemeValidationError[] = [];
	const warnings: ThemeValidationError[] = [];
	if (!isPlainObject(raw)) {
		return {
			ok: false,
			errors: [{ field: '$', message: '根节点必须是 JSON 对象' }],
			warnings,
		};
	}

	if (raw.schemaVersion !== CUSTOM_THEME_SCHEMA_VERSION) {
		errors.push({ field: 'schemaVersion', message: 'schemaVersion 必须为 1' });
	}

	const id = raw.id;
	if (typeof id !== 'string' || !CUSTOM_THEME_ID_RE.test(id)) {
		errors.push({ field: 'id', message: 'id 须为小写字母/数字/连字符，≤40 字符且不以连字符开头' });
	} else {
		if ((BUILTIN_APPEARANCE_STYLES as readonly string[]).includes(id)) {
			errors.push({ field: 'id', message: `id 不得撞内置主题名 "${id}"` });
		}
		if (expectedId !== undefined && id !== expectedId) {
			errors.push({ field: 'id', message: `id 必须与文件名一致（期望 "${expectedId}"）` });
		}
	}

	const name = validateName(raw.name, errors);

	let base: BuiltinAppearanceStyle = 'simple';
	if (raw.base !== undefined) {
		if (
			typeof raw.base !== 'string' ||
			!(BUILTIN_APPEARANCE_STYLES as readonly string[]).includes(raw.base)
		) {
			errors.push({ field: 'base', message: 'base 必须是 8 档内置主题之一' });
		} else {
			base = raw.base as BuiltinAppearanceStyle;
			if (PARTIAL_SUPPORT_BASES.has(base)) {
				warnings.push({
					field: 'base',
					message: `base="${base}" 仅继承组件样式、色板覆盖不完整（部分支持），推荐改用 simple / modern / card`,
				});
			}
		}
	}

	const paletteRaw = raw.palette;
	let palette: CustomThemeManifest['palette'] = {};
	if (paletteRaw === undefined) {
		errors.push({ field: 'palette', message: '必须提供 palette' });
	} else if (!isPlainObject(paletteRaw)) {
		errors.push({ field: 'palette', message: 'palette 必须是对象' });
	} else {
		for (const key of Object.keys(paletteRaw)) {
			if (key !== 'light' && key !== 'dark') {
				errors.push({ field: `palette.${key}`, message: '仅支持 light / dark 色板' });
			}
		}
		if (paletteRaw.light !== undefined) {
			palette.light = validatePaletteEntry(paletteRaw.light, 'palette.light', base, errors);
		}
		if (paletteRaw.dark !== undefined) {
			palette.dark = validatePaletteEntry(paletteRaw.dark, 'palette.dark', base, errors);
		}
	}

	let mode: CustomThemeManifest['mode'];
	if (raw.mode === undefined) {
		mode = palette.light && palette.dark ? 'auto' : 'light';
	} else if (raw.mode === 'auto' || raw.mode === 'light' || raw.mode === 'dark') {
		mode = raw.mode;
	} else {
		errors.push({ field: 'mode', message: 'mode 必须是 auto / light / dark' });
		mode = 'auto';
	}
	if (mode === 'auto' && (!palette.light || !palette.dark)) {
		errors.push({ field: 'palette', message: 'mode="auto" 必须同时提供 palette.light 与 palette.dark' });
	}

	const geometry = validateGeometry(raw.geometry, errors);
	const effects = validateEffects(raw.effects, errors);
	if (effects && base !== 'glass') {
		if (typeof effects.blur === 'string') {
			warnings.push({
				field: 'effects.blur',
				message: 'effects.blur 仅 base: glass 生效',
			});
		}
		if (typeof effects.shadow === 'string') {
			warnings.push({
				field: 'effects.shadow',
				message: 'effects.shadow 仅 base: glass 生效',
			});
		}
		if (effects.aurora !== undefined) {
			warnings.push({
				field: 'effects.aurora',
				message: 'effects.aurora 仅 base: glass 生效（其他基档需自行在 css 中补定位/隔离）',
			});
		}
	}
	const tokens = validateTokens(raw.tokens, errors);
	const css = validateCss(raw.css, errors);
	const exportGlassDegraded =
		raw.exportGlassDegraded === true ? true : undefined;

	if (errors.length > 0) {
		return { ok: false, errors, warnings };
	}

	const manifest: CustomThemeManifest = {
		schemaVersion: CUSTOM_THEME_SCHEMA_VERSION,
		id: id as string,
		name: name as ThemeName,
		base,
		mode,
		palette,
	};
	if (geometry) manifest.geometry = geometry;
	if (effects) manifest.effects = effects;
	if (tokens) manifest.tokens = tokens;
	if (css) manifest.css = css;
	if (exportGlassDegraded) manifest.exportGlassDegraded = exportGlassDegraded;

	return { ok: true, errors: [], warnings, manifest };
}

/** 按当前语言取主题显示名（缺则回落 en → id）。 */
export function getThemeDisplayName(
	name: ThemeName,
	lang: string,
	fallbackId: string,
): string {
	if (typeof name === 'string') return name || fallbackId;
	const normalized = lang.toLowerCase();
	if (normalized.startsWith('zh-tw') || normalized === 'zh-hk' || normalized === 'zh-mo') {
		return name['zh-tw']?.trim() || name.en?.trim() || fallbackId;
	}
	if (normalized.startsWith('zh')) {
		return name['zh-cn']?.trim() || name.en?.trim() || fallbackId;
	}
	return name.en?.trim() || name['zh-cn']?.trim() || fallbackId;
}

export type { BadgeInkField };
