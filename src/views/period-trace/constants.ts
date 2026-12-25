/**
 * 「时段轨迹」视图类型与叶子状态编解码（[[Plan-20261225-223738]] §0.2 / §3.2）。
 *
 * 视图类型放独立叶子常量模块，供 `task-view-routing` 与视图类共同引用，
 * 避免值级环。状态只持久化筛选器 + 折叠集合，不存 chip 列表。
 */

import {
	DEFAULT_PERIOD_TRACE_FILTER,
	decodePeriodTraceFilter,
	encodePeriodTraceFilter,
	type PeriodTraceFilter,
} from '../../tasks-center/period-trace-model';

export const IOTO_PERIOD_TRACE_VIEW_TYPE = 'IOTOPeriodTrace';

export const PERIOD_TRACE_FILTER_STORAGE_KEY = 'ioto-pt-filter-v1';

export const PERIOD_TRACE_LOADING_RENDER_DELAY_MS = 120;

export interface PeriodTraceViewState {
	filter: PeriodTraceFilter;
	/** 显式收起的项目名（默认全部展开） */
	collapsedProjectNames: string[];
	/** 显式展开的任务路径（默认全部收起） */
	expandedTaskPaths: string[];
}

export const DEFAULT_PERIOD_TRACE_VIEW_STATE: PeriodTraceViewState = {
	filter: DEFAULT_PERIOD_TRACE_FILTER,
	collapsedProjectNames: [],
	expandedTaskPaths: [],
};

function parseStringArray(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const seen = new Set<string>();
	for (const item of value) {
		if (typeof item === 'string' && item.length > 0) seen.add(item);
	}
	return [...seen];
}

/** 脏值一律忽略（对应字段返回 undefined），不抛错。 */
export function parsePeriodTraceViewState(state: unknown): Partial<PeriodTraceViewState> {
	if (!state || typeof state !== 'object') return {};
	const candidate = state as Record<string, unknown>;
	const parsed: Partial<PeriodTraceViewState> = {};
	if ('filter' in candidate) {
		parsed.filter = decodePeriodTraceFilter(candidate.filter);
	}
	const collapsed = parseStringArray(candidate.collapsedProjectNames);
	if (collapsed) parsed.collapsedProjectNames = collapsed;
	const expanded = parseStringArray(candidate.expandedTaskPaths);
	if (expanded) parsed.expandedTaskPaths = expanded;
	return parsed;
}

export function mergePeriodTraceViewState(
	current: PeriodTraceViewState,
	parsed: Partial<PeriodTraceViewState>,
): PeriodTraceViewState {
	return {
		filter: parsed.filter ?? current.filter,
		collapsedProjectNames:
			parsed.collapsedProjectNames ?? [...current.collapsedProjectNames],
		expandedTaskPaths:
			parsed.expandedTaskPaths ?? [...current.expandedTaskPaths],
	};
}

export function encodePeriodTraceState(
	state: PeriodTraceViewState,
): Record<string, unknown> {
	return {
		filter: encodePeriodTraceFilter(state.filter),
		collapsedProjectNames: [...state.collapsedProjectNames],
		expandedTaskPaths: [...state.expandedTaskPaths],
	};
}
