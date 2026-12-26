/**
 * 项目轨迹区间文案（纯函数，零 DOM、零 `obsidian` 运行时导入）。
 */

import {
	shortDate,
	toLocalDateString,
	type TaskTimeBounds,
} from '../../tasks-center/task-time-range';

/**
 * 项目轨迹区间文案：
 * - 双端闭合同日 → 单日 `12-26`
 * - 双端闭合跨天 → `12-12 – 12-26`
 * - 仅开始（预设滚动窗口 / 仅开始自定义）→ `12-12 – 至今`
 * - 仅结束（仅结束自定义）→ `至今 – 12-26`
 * - 双端皆空 → `''`
 */
export function formatPeriodTraceRange(
	bounds: TaskTimeBounds,
	nowMs: number,
	untilNowLabel: string,
): string {
	const start =
		bounds.startMs === undefined
			? ''
			: shortDate(toLocalDateString(bounds.startMs), nowMs);
	const end =
		bounds.endMs === undefined
			? ''
			: shortDate(toLocalDateString(bounds.endMs), nowMs);
	if (start && end) return start === end ? start : `${start} – ${end}`;
	if (start) return `${start} – ${untilNowLabel}`;
	if (end) return `${untilNowLabel} – ${end}`;
	return '';
}
