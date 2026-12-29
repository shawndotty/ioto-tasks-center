import { clampExportScale } from './export';
import {
	DEFAULT_EXPORT_IMAGE_FIXED_WIDTH,
	DEFAULT_SETTINGS,
	EXPORT_IMAGE_FIXED_WIDTH_MAX,
	EXPORT_IMAGE_FIXED_WIDTH_MIN,
	type ProjectListGroupMode,
	type ProjectListSortMode,
	type TaskFileLinkViewMode,
	type TaskListCustomSortDirection,
	type TaskListSortMode,
	type TaskLinkBadgeBackgroundMode,
	type TaskSearchEntryMode,
	type TaskViewAppearanceStyle,
	type TaskViewExportWidthMode,
	type TasksCenterAppearanceMode,
} from './settings-types';
import {
	DEFAULT_CUSTOM_THEMES_FOLDER,
	isCustomThemeStyle,
	type CustomThemeManifest,
} from './custom-themes/schema';
import {
	isAppearanceStyleId,
	isProjectListGroupMode,
	isProjectListSortMode,
	isTaskFileLinkViewMode,
	isTaskListCustomSortDirection,
	isTaskListSortMode,
	isTaskLinkBadgeBackgroundMode,
	isTaskViewExportWidthMode,
	isTasksCenterAppearanceMode,
} from './settings-options';
import {
	normalizeInputRootPath,
	normalizeOutcomeRootPath,
	normalizeOutputRootPath,
	normalizeTasksRootPath,
} from './tasks-center/types';

export function normalizeTaskSearchEntryMode(
	value: unknown,
): TaskSearchEntryMode {
	return value === 'modal' ? 'modal' : 'inline';
}

/**
 * 归一化 Task View「显示最近任务」的阈值：取整；`< 1` 或非有限数回退默认值。
 */
export function normalizeRecentTaskCount(value: unknown): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) {
		return DEFAULT_SETTINGS.recentTaskCount;
	}

	const floored = Math.floor(parsed);
	return floored < 1 ? DEFAULT_SETTINGS.recentTaskCount : floored;
}

export function normalizeExportImageWidthMode(
	value: unknown,
): TaskViewExportWidthMode {
	return isTaskViewExportWidthMode(value) ? value : 'view';
}

/** 固定宽度归一化：非数 / 越界回落默认，再取整。 */
export function normalizeExportImageFixedWidth(value: unknown): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) {
		return DEFAULT_EXPORT_IMAGE_FIXED_WIDTH;
	}
	const rounded = Math.round(parsed);
	if (rounded < EXPORT_IMAGE_FIXED_WIDTH_MIN) {
		return EXPORT_IMAGE_FIXED_WIDTH_MIN;
	}
	if (rounded > EXPORT_IMAGE_FIXED_WIDTH_MAX) {
		return EXPORT_IMAGE_FIXED_WIDTH_MAX;
	}
	return rounded;
}

/** 导出倍率归一化：委托 `export.ts` 的夹取（非数 / 越界回落默认，按 0.5 步长取整）。 */
export function normalizeExportImageScale(value: unknown): number {
	return clampExportScale(value);
}

export function normalizeTaskLinkBadgeBackgroundMode(
	value: unknown,
): TaskLinkBadgeBackgroundMode {
	return typeof value === 'string' && isTaskLinkBadgeBackgroundMode(value)
		? value
		: 'multicolor';
}

/** `themes` 必填：杜绝空默认把合法 `custom:<id>` 静默归一成 `glass`（[[Plan-20261229-203621]] S1）。 */
export function normalizeTaskViewAppearanceStyle(
	value: unknown,
	themes: readonly CustomThemeManifest[],
): TaskViewAppearanceStyle {
	return isAppearanceStyleId(value, themes) ? value : 'glass';
}

/**
 * 启动加载阶段的 appearanceStyle 归一化：`custom:<id>` 原样保留（等 onLayoutReady
 * 首扫后再用 `revalidateThemeSelection` 复验，不能拿空主题表直接判死）；
 * 其余值按既有规则回落 `glass`。
 */
export function normalizeTaskViewAppearanceStyleOnLoad(
	value: unknown,
): TaskViewAppearanceStyle {
	if (isCustomThemeStyle(value)) return value;
	return normalizeTaskViewAppearanceStyle(value, []);
}

export interface ThemeSelectionRevalidation {
	appearanceStyle: TaskViewAppearanceStyle;
	fellBack: boolean;
}

/** 主题表就绪后复验当前选择：合法保留；失效 `custom:<id>` 回落 `glass` 并标记 fellBack。 */
export function revalidateThemeSelection(
	value: unknown,
	themes: readonly CustomThemeManifest[],
): ThemeSelectionRevalidation {
	const appearanceStyle = normalizeTaskViewAppearanceStyle(value, themes);
	const fellBack =
		isCustomThemeStyle(value) && appearanceStyle !== value;
	return { appearanceStyle, fellBack };
}

/** 主题文件夹路径：空白回落默认路径。 */
export function normalizeCustomThemesFolder(value: unknown): string {
	return typeof value === 'string' && value.trim()
		? value.trim()
		: DEFAULT_CUSTOM_THEMES_FOLDER;
}

/** 任务中心外观模式：非法值 / 缺键一律回落 `'default'`（保持现状）。 */
export function normalizeTasksCenterAppearanceMode(
	value: unknown,
): TasksCenterAppearanceMode {
	return typeof value === 'string' && isTasksCenterAppearanceMode(value)
		? value
		: 'default';
}

/** 任务视图内链接打开方式：非 `'markdown'` / `'inherit'` 一律回落 `'inherit'`。 */
export function normalizeTaskFileLinkView(
	value: unknown,
): TaskFileLinkViewMode {
	return typeof value === 'string' && isTaskFileLinkViewMode(value)
		? value
		: 'inherit';
}

export function normalizeConfiguredTasksRootPath(path: string): string {
	return normalizeTasksRootPath(path);
}

export function normalizeConfiguredInputRootPath(path: string): string {
	return normalizeInputRootPath(path);
}

export function normalizeConfiguredOutputRootPath(path: string): string {
	return normalizeOutputRootPath(path);
}

export function normalizeConfiguredOutcomeRootPath(path: string): string {
	return normalizeOutcomeRootPath(path);
}

export function normalizeProjectListSortMode(
	input: unknown,
): ProjectListSortMode {
	return typeof input === 'string' && isProjectListSortMode(input)
		? input
		: DEFAULT_SETTINGS.projectListSortMode;
}

export function normalizeProjectListGroupMode(
	input: unknown,
): ProjectListGroupMode {
	return typeof input === 'string' && isProjectListGroupMode(input)
		? input
		: DEFAULT_SETTINGS.projectListGroupMode;
}

/** 自定义排序属性名长度上限；超过视为无效（回空串），避免截断后误匹配别的属性。 */
const TASK_LIST_CUSTOM_SORT_PROPERTY_MAX_LENGTH = 100;

/**
 * 归一化任务列表自定义排序属性名：
 * 非字符串 / 空白 / 超长 → `''`（关闭）；去掉换行、trim、去首尾匹配引号后再 trim。
 */
export function normalizeTaskListCustomSortProperty(
	input: unknown,
): string {
	if (typeof input !== 'string') {
		return '';
	}

	let value = input.replace(/[\r\n]+/g, ' ').trim();
	if (value.length >= 2) {
		const firstChar = value[0];
		const lastChar = value[value.length - 1];
		if (
			(firstChar === '"' && lastChar === '"') ||
			(firstChar === "'" && lastChar === "'")
		) {
			value = value.slice(1, -1).trim();
		}
	}

	if (value.length > TASK_LIST_CUSTOM_SORT_PROPERTY_MAX_LENGTH) {
		return '';
	}

	return value;
}

/** 自定义排序方向：仅 `'desc'` 保留，其余一律回落 `'asc'`。 */
export function normalizeTaskListCustomSortDirection(
	input: unknown,
): TaskListCustomSortDirection {
	return typeof input === 'string' && isTaskListCustomSortDirection(input)
		? input
		: DEFAULT_SETTINGS.taskListCustomSortDirection;
}

/** 任务列表基础排序：非法值 / 缺键回落默认值（顺带补齐的守卫）。 */
export function normalizeTaskListSortMode(input: unknown): TaskListSortMode {
	return typeof input === 'string' && isTaskListSortMode(input)
		? input
		: DEFAULT_SETTINGS.taskListSortMode;
}

export function normalizeProjectCategoryOptions(input: unknown): string[] {
	if (!Array.isArray(input)) {
		return [];
	}

	const set = new Set<string>();
	for (const item of input) {
		if (typeof item !== 'string') {
			continue;
		}

		const normalized = item.trim();
		if (normalized) {
			set.add(normalized);
		}
	}

	return [...set].sort((left, right) =>
		left.localeCompare(right, undefined, { numeric: true }),
	);
}


