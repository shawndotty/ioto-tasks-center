/**
 * 自定义主题文件夹路径的纯归一化/校验（叶子模块，零运行时依赖，禁止 import obsidian）。
 *
 * 语义见 [[Plan-20261229-212336]] S1：
 * - 路径相对 vault 根目录；空白回落默认路径。
 * - 非法输入在**更新时**返回 error（不静默回落），在**加载时**由
 *   `normalizeCustomThemesFolder` 回落默认路径。
 * - 绝对路径必须在任何替换/剥斜杠之前按原串判定，避免前导 `/` 被剥掉后漏判。
 */
import { DEFAULT_CUSTOM_THEMES_FOLDER } from './schema';

export type CustomThemeFolderError =
	| 'absolute'
	| 'parent'
	| 'root'
	| 'obsidianDir';

export type CustomThemeFolderParseResult =
	| { ok: true; path: string }
	| { ok: false; error: CustomThemeFolderError };

/** 更新时用：空白 → 默认路径；非法 → ok:false + error 码。 */
export function parseCustomThemesFolder(
	value: unknown,
): CustomThemeFolderParseResult {
	if (typeof value !== 'string') {
		return { ok: true, path: DEFAULT_CUSTOM_THEMES_FOLDER };
	}
	const trimmed = value.trim();
	if (!trimmed) {
		return { ok: true, path: DEFAULT_CUSTOM_THEMES_FOLDER };
	}

	if (
		trimmed.startsWith('/') ||
		trimmed.startsWith('\\') ||
		/^[A-Za-z]:/.test(trimmed)
	) {
		return { ok: false, error: 'absolute' };
	}

	const segments = trimmed
		.replace(/\\/g, '/')
		.split('/')
		.map((segment) => segment.trim())
		.filter((segment) => segment !== '' && segment !== '.');

	if (segments.includes('..')) {
		return { ok: false, error: 'parent' };
	}

	const normalized = segments.join('/');
	if (!normalized) {
		return { ok: false, error: 'root' };
	}

	if (
		// eslint-disable-next-line obsidianmd/hardcoded-config-path -- 纯函数模块禁止 import obsidian，按 Plan D4 固定拒绝 .obsidian 目录
		normalized === '.obsidian' ||
		// eslint-disable-next-line obsidianmd/hardcoded-config-path -- 同上：拒绝 .obsidian 及其子目录
		normalized.startsWith('.obsidian/')
	) {
		return { ok: false, error: 'obsidianDir' };
	}

	return { ok: true, path: normalized };
}

/** 加载/归一化用：parse 失败也回落默认路径。 */
export function normalizeCustomThemesFolder(value: unknown): string {
	const parsed = parseCustomThemesFolder(value);
	return parsed.ok ? parsed.path : DEFAULT_CUSTOM_THEMES_FOLDER;
}
