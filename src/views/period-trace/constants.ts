/**
 * 「时段轨迹」视图类型与叶子状态编解码（[[Plan-20261225-223738]] §0.2 / §3.2，
 * [[Plan-20261225-230909]] §3.1）。
 *
 * 视图类型放独立叶子常量模块，供 `task-view-routing` 与视图类共同引用，
 * 避免值级环。状态只持久化筛选器 + 下钻层级，不存 chip 列表。
 */

import {
	DEFAULT_PERIOD_TRACE_FILTER,
	decodePeriodTraceFilter,
	encodePeriodTraceFilter,
	type PeriodTraceDrill,
	type PeriodTraceFilter,
} from '../../tasks-center/period-trace-model';

export const IOTO_PERIOD_TRACE_VIEW_TYPE = 'IOTOPeriodTrace';

export const PERIOD_TRACE_FILTER_STORAGE_KEY = 'ioto-pt-filter-v1';

export const PERIOD_TRACE_LOADING_RENDER_DELAY_MS = 120;

export interface PeriodTraceViewState {
	filter: PeriodTraceFilter;
	drill: PeriodTraceDrill;
}

export const DEFAULT_PERIOD_TRACE_DRILL: PeriodTraceDrill = { level: 'projects' };

export const DEFAULT_PERIOD_TRACE_VIEW_STATE: PeriodTraceViewState = {
	filter: DEFAULT_PERIOD_TRACE_FILTER,
	drill: DEFAULT_PERIOD_TRACE_DRILL,
};

function parseDrill(value: unknown): PeriodTraceDrill | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const candidate = value as Record<string, unknown>;
	if (candidate.level === 'projects') return { level: 'projects' };
	if (candidate.level === 'project') {
		if (typeof candidate.project !== 'string' || candidate.project.length === 0) {
			return undefined;
		}
		return { level: 'project', project: candidate.project };
	}
	if (candidate.level === 'task') {
		if (
			typeof candidate.project !== 'string' ||
			candidate.project.length === 0 ||
			typeof candidate.task !== 'string' ||
			candidate.task.length === 0
		) {
			return undefined;
		}
		return {
			level: 'task',
			project: candidate.project,
			task: candidate.task,
		};
	}
	return undefined;
}

/** 脏值一律忽略（对应字段返回 undefined），不抛错。 */
export function parsePeriodTraceViewState(state: unknown): Partial<PeriodTraceViewState> {
	if (!state || typeof state !== 'object') return {};
	const candidate = state as Record<string, unknown>;
	const parsed: Partial<PeriodTraceViewState> = {};
	if ('filter' in candidate) {
		parsed.filter = decodePeriodTraceFilter(candidate.filter);
	}
	if ('drill' in candidate) {
		const drill = parseDrill(candidate.drill);
		if (drill) parsed.drill = drill;
	}
	return parsed;
}

export function mergePeriodTraceViewState(
	current: PeriodTraceViewState,
	parsed: Partial<PeriodTraceViewState>,
): PeriodTraceViewState {
	return {
		filter: parsed.filter ?? current.filter,
		drill: parsed.drill ?? current.drill,
	};
}

export function encodePeriodTraceState(
	state: PeriodTraceViewState,
): Record<string, unknown> {
	return {
		filter: encodePeriodTraceFilter(state.filter),
		drill: state.drill,
	};
}
