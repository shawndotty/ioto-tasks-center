/**
 * 外观风格类名映射：IOTOTask 视图与优先级四象限共用一份真值。
 *
 * `card` 为基线，不挂任何风格类；另外七档各挂一个 `is-*` 类且互斥。
 * 自定义主题 `custom:<id>` 额外挂 `is-<base>` 与 `is-ctc-<id>`，并写入
 * `data-ioto-appearance` 供真机 / 导出自检（[[Plan-20261229-194827]] §2.3）。
 * 叶子模块，只依赖纯模块，不引入 `obsidian`（值级无环）。
 */

import {
	customStyleId,
	type BuiltinAppearanceStyle,
} from '../custom-themes/schema';
import { customThemeRegistry } from '../custom-themes/registry';
import type {
	TasksCenterAppearanceMode,
	TaskViewAppearanceStyle,
} from '../settings-types';

export interface AppearanceClassTarget {
	toggleClass(cls: string, on: boolean): void;
	getAttribute?(name: string): string | null;
	setAttribute?(name: string, value: string): void;
}

const BUILTIN_CLASS_BY_STYLE: Record<BuiltinAppearanceStyle, string> = {
	glass: 'is-glass',
	modern: 'is-modern',
	simple: 'is-simple',
	card: '',
	morandi: 'is-morandi',
	sage: 'is-sage',
	nebula: 'is-nebula',
	deepseek: 'is-deepseek',
};

const ALL_BUILTIN_CLASSES = Object.values(BUILTIN_CLASS_BY_STYLE).filter(Boolean);

export function applyAppearanceStyleClasses(
	el: AppearanceClassTarget,
	style: TaskViewAppearanceStyle,
): void {
	// 先摘旧 `is-ctc-*`：既覆盖当前 data 属性记录，也覆盖注册表中所有主题
	// （删主题 / 改文件夹时也能摘干净）。
	const previous = el.getAttribute?.('data-ioto-appearance');
	const previousId = previous ? customStyleId(previous) : null;
	if (previousId) {
		el.toggleClass(`is-ctc-${previousId}`, false);
	}
	for (const manifest of customThemeRegistry.list()) {
		el.toggleClass(`is-ctc-${manifest.id}`, false);
	}
	for (const cls of ALL_BUILTIN_CLASSES) {
		el.toggleClass(cls, false);
	}

	const customId = customStyleId(style);
	if (customId !== null) {
		const base = customThemeRegistry.getBase(customId);
		if (base !== null) {
			const baseClass = BUILTIN_CLASS_BY_STYLE[base];
			if (baseClass) el.toggleClass(baseClass, true);
			el.toggleClass(`is-ctc-${customId}`, true);
		}
		el.setAttribute?.('data-ioto-appearance', style);
		return;
	}

	const builtinClass = BUILTIN_CLASS_BY_STYLE[style as BuiltinAppearanceStyle];
	if (builtinClass) el.toggleClass(builtinClass, true);
	el.setAttribute?.('data-ioto-appearance', style);
}

/**
 * 任务中心该挂哪一档外观（[[Plan-20261116-183314]] §3.3）：
 * `default` 与 `follow + card` 都返回 `null`（不挂类 = 保持现状）。
 */
export function resolveTasksCenterAppearanceStyle(
	mode: TasksCenterAppearanceMode,
	style: TaskViewAppearanceStyle,
): TaskViewAppearanceStyle | null {
	if (mode !== 'follow') {
		return null;
	}

	return style === 'card' ? null : style;
}

export function applyTasksCenterAppearance(
	el: AppearanceClassTarget,
	mode: TasksCenterAppearanceMode,
	style: TaskViewAppearanceStyle,
): void {
	applyAppearanceStyleClasses(
		el,
		resolveTasksCenterAppearanceStyle(mode, style) ?? 'card',
	);
}
