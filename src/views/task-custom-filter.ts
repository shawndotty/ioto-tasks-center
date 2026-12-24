import type {
	CustomFilterMatchMode,
	CustomFilterOperator,
	CustomTaskFilterCondition,
	CustomTaskFilterFilterItem,
	CustomTaskFilterTabConfig,
} from '../settings-types';
import type { TaskFileEntry } from '../tasks-center/types';
import {
	isCustomFilterGroup,
	isRecord,
	normalizeFilterItems,
} from './task-custom-filter-normalize';

export {
	getAllowedCustomFilterOperators,
	hasCustomFilterPropertyCondition,
	isCustomFilterGroup,
} from './task-custom-filter-normalize';

export const CUSTOM_TASK_FILTER_ID_PREFIX = 'custom:';
export const CUSTOM_TASK_FILTER_LABEL_MAX_LENGTH = 20;

export type CustomTaskFilterTabId = `custom:${string}`;

const FRONTMATTER_BLOCK_PATTERN = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const bodyTextCache = new WeakMap<TaskFileEntry, string>();

type ConditionEvaluator = (
	task: TaskFileEntry,
	props?: Record<string, unknown>,
) => boolean;

export function isCustomTaskFilterTabId(
	value: unknown,
): value is CustomTaskFilterTabId {
	return (
		typeof value === 'string' &&
		value.startsWith(CUSTOM_TASK_FILTER_ID_PREFIX) &&
		value.length > CUSTOM_TASK_FILTER_ID_PREFIX.length
	);
}

export function createCustomTaskFilterId(): string {
	let uuid = '';
	try {
		if (typeof crypto !== 'undefined' && crypto.randomUUID) {
			uuid = crypto.randomUUID();
		}
	} catch {
		// fall through to timestamp-based fallback
	}
	if (!uuid) {
		uuid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	}
	return `${CUSTOM_TASK_FILTER_ID_PREFIX}${uuid}`;
}

export function normalizeCustomTaskFilterTabs(
	value: unknown,
): CustomTaskFilterTabConfig[] {
	if (!Array.isArray(value)) {
		return [];
	}

	const seenIds = new Set<string>();
	const result: CustomTaskFilterTabConfig[] = [];
	for (const raw of value) {
		if (!isRecord(raw)) {
			continue;
		}
		const id = raw.id;
		if (typeof id !== 'string' || !isCustomTaskFilterTabId(id) || seenIds.has(id)) {
			continue;
		}
		const label = typeof raw.label === 'string' ? raw.label.trim() : '';
		if (!label) {
			continue;
		}
		const conditions = normalizeFilterItems(raw.conditions, id, 1);
		if (conditions.length === 0) {
			continue;
		}
		seenIds.add(id);
		const item: CustomTaskFilterTabConfig = {
			id,
			label: label.slice(0, CUSTOM_TASK_FILTER_LABEL_MAX_LENGTH),
			matchMode: raw.matchMode === 'any' ? 'any' : 'all',
			conditions,
		};
		const projectNames = normalizeCustomFilterProjectNames(raw.projectNames);
		if (projectNames) {
			item.projectNames = projectNames;
		}
		result.push(item);
	}

	return result;
}

export function normalizeCustomFilterProjectNames(
	value: unknown,
): string[] | undefined {
	if (!Array.isArray(value)) {
		return undefined;
	}
	const result: string[] = [];
	const seen = new Set<string>();
	for (const item of value) {
		if (typeof item !== 'string') {
			continue;
		}
		const name = item.trim();
		if (!name || seen.has(name)) {
			continue;
		}
		seen.add(name);
		result.push(name);
	}
	return result.length > 0 ? result : undefined;
}

export function filterCustomTaskFilterTabsForProject(
	customTabs: readonly CustomTaskFilterTabConfig[],
	projectName: string | null | undefined,
): CustomTaskFilterTabConfig[] {
	const current = projectName ?? null;
	return customTabs.filter((config) => {
		const names = config.projectNames;
		if (!names || names.length === 0) {
			return true;
		}
		return current !== null && names.includes(current);
	});
}

function getBodyText(task: TaskFileEntry): string {
	const cached = bodyTextCache.get(task);
	if (cached !== undefined) {
		return cached;
	}
	const content = task.content ?? '';
	const match = content.match(FRONTMATTER_BLOCK_PATTERN);
	const body = match ? content.slice(match[0].length) : content;
	bodyTextCache.set(task, body);
	return body;
}

function isScalar(value: unknown): value is string | number | boolean {
	return (
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean'
	);
}

function hasComparableValue(value: unknown): boolean {
	if (!isScalar(value)) {
		if (Array.isArray(value)) {
			return value.length > 0;
		}
		return false;
	}
	if (typeof value === 'string') {
		return value.trim().length > 0;
	}
	if (typeof value === 'number') {
		return Number.isFinite(value);
	}
	return true;
}

function getFieldValue(
	task: TaskFileEntry,
	condition: CustomTaskFilterCondition,
	props?: Record<string, unknown>,
): unknown {
	switch (condition.fieldType) {
		case 'title':
			return task.title ?? '';
		case 'content':
			return getBodyText(task);
		case 'status':
			return task.status?.key;
		case 'priority':
			return task.priority;
		case 'starred':
			return task.starred;
		case 'property': {
			const source = props ?? task.propertyValues ?? {};
			return source[condition.propertyKey ?? ''];
		}
	}
}

function matchScalar(
	actual: string | number | boolean,
	target: string,
	targetLower: string,
	operator: CustomFilterOperator,
	caseSensitive: boolean,
): boolean {
	if (typeof actual === 'boolean') {
		const actualText = actual ? 'true' : 'false';
		const expected = targetLower === 'true' || targetLower === 'false'
			? targetLower
			: target.toLowerCase();
		return operator === 'equals' || operator === 'notEquals'
			? actualText === expected
			: actualText.includes(targetLower);
	}

	if (typeof actual === 'number' && operator !== 'contains' && operator !== 'notContains') {
		const targetNumber = Number(target);
		if (target !== '' && Number.isFinite(targetNumber)) {
			const equal = targetNumber === actual;
			return operator === 'equals' ? equal : !equal;
		}
	}

	const leftRaw = String(actual);
	const left = caseSensitive ? leftRaw : leftRaw.toLowerCase();
	const right = caseSensitive ? target : targetLower;
	switch (operator) {
		case 'contains':
		case 'notContains':
			return left.includes(right);
		default:
			return left === right;
	}
}

function matchPositive(
	rawValue: unknown,
	target: string,
	targetLower: string,
	operator: CustomFilterOperator,
	caseSensitive: boolean,
): boolean {
	const effectiveCaseSensitive =
		typeof rawValue === 'boolean' ? false : caseSensitive;
	if (Array.isArray(rawValue)) {
		return rawValue
			.filter(isScalar)
			.some((element) =>
				matchScalar(
					element,
					target,
					targetLower,
					operator,
					effectiveCaseSensitive,
				),
			);
	}
	if (!isScalar(rawValue)) {
		return false;
	}
	return matchScalar(
		rawValue,
		target,
		targetLower,
		operator,
		effectiveCaseSensitive,
	);
}

function evaluateCondition(
	condition: CustomTaskFilterCondition,
	task: TaskFileEntry,
	props?: Record<string, unknown>,
): boolean {
	const rawValue = getFieldValue(task, condition, props);
	const hasValue = hasComparableValue(rawValue);
	if (condition.operator === 'exists') {
		return hasValue;
	}
	if (condition.operator === 'notExists') {
		return !hasValue;
	}
	if (!hasValue) {
		return false;
	}

	const target = condition.value ?? '';
	const targetLower = target.toLowerCase();
	const caseSensitive = condition.caseSensitive === true;
	if (condition.operator === 'notContains' || condition.operator === 'notEquals') {
		const positiveOperator =
			condition.operator === 'notContains' ? 'contains' : 'equals';
		return !matchPositive(
			rawValue,
			target,
			targetLower,
			positiveOperator,
			caseSensitive,
		);
	}

	return matchPositive(
		rawValue,
		target,
		targetLower,
		condition.operator,
		caseSensitive,
	);
}

function compileItems(
	items: readonly CustomTaskFilterFilterItem[],
	matchMode: CustomFilterMatchMode,
): ConditionEvaluator {
	if (items.length === 0) {
		return () => false;
	}
	const evaluators: ConditionEvaluator[] = items.map((item) =>
		isCustomFilterGroup(item)
			? compileItems(item.conditions, item.matchMode)
			: (task, props) => evaluateCondition(item, task, props),
	);
	const isAny = matchMode === 'any';
	return (task, props) =>
		isAny
			? evaluators.some((evaluate) => evaluate(task, props))
			: evaluators.every((evaluate) => evaluate(task, props));
}

export function compileCustomTaskFilter(
	config: CustomTaskFilterTabConfig,
): (task: TaskFileEntry, props?: Record<string, unknown>) => boolean {
	return compileItems(config.conditions, config.matchMode);
}

export function matchesCustomTaskFilter(
	task: TaskFileEntry,
	config: CustomTaskFilterTabConfig,
	props?: Record<string, unknown>,
): boolean {
	return compileCustomTaskFilter(config)(task, props);
}
