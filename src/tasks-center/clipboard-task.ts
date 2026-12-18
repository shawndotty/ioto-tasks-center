/**
 * 剪贴板文本 → 任务行的纯函数层（[[Plan-20261218-092854]] §4.1）。
 *
 * 规范化与任务行构造直接复用既有口径，不另起一套：
 * - 文本规范化委托 `normalizeLinkedTaskSelection`（换行折叠为空格、压缩空白、trim）；
 * - 任务行构造委托 `buildTopLevelTaskLine`（强制 0 级顶层任务行，保留参照行列表符号）。
 */

import { normalizeLinkedTaskSelection } from './linked-task';
import { buildTopLevelTaskLine } from './note-task-line';

/** 剪贴板文本规范化：换行折叠为空格、压缩连续空白、去掉首尾空白。 */
export function normalizeClipboardText(text: string): string {
	return normalizeLinkedTaskSelection(text);
}

/** 规范化后为空即视为无可用文本（纯空白 / 仅换行）。 */
export function isClipboardTextEmpty(text: string): boolean {
	return normalizeClipboardText(text).length === 0;
}

/** 用规范化后的剪贴板文本构造一条顶层任务行。 */
export function buildTaskLineFromClipboardText(
	referenceLine: string,
	text: string,
): string {
	return buildTopLevelTaskLine(referenceLine, normalizeClipboardText(text));
}
