import type {
	CustomFilterFieldType,
	CustomFilterOperator,
	CustomTaskFilterCondition,
	CustomTaskFilterTabConfig,
} from '../settings-types';
import type { TaskFileEntry } from '../tasks-center/types';

export const CUSTOM_TASK_FILTER_ID_PREFIX = 'custom:';
export const CUSTOM_TASK_FILTER_LABEL_MAX_LENGTH = 20;

export type CustomTaskFilterTabId = `custom:${string}`;

const STRING_OPERATORS: readonly CustomFilterOperator[] = [
	'contains',
	'notContains',
	'equals',
	'notEquals',
];

const PROPERTY_OPERATORS: readonly CustomFilterOperator[] = [
	...STRING_OPERATORS,
	'exists',
	'notExists',
];

const ALLOWED_OPERATORS: Record<
	CustomFilterFieldType,
	readonly CustomFilterOperator[]
> = {
	title: STRING_OPERATORS,
	content: ['contains', 'notContains'],
	status: ['equals', 'notEquals'],
	priority: ['equals', 'notEquals'],
	starred: ['equals'],
	property: PROPERTY_OPERATORS,
};

const FIELD_TYPES = new Set<CustomFilterFieldType>([
	'title',
	'content',
	'status',
	'priority',
	'starred',
	'property',
]);

const STATUS_VALUES = new Set(['todo', 'in-progress', 'completed', 'empty']);
const FRONTMATTER_BLOCK_PATTERN = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const bodyTextCache = new WeakMap<TaskFileEntry, string>();

type ConditionEvaluator = (
	task: TaskFileEntry,
	props?: Record<string, unknown>,
) => boolean;

interface CompiledCondition {
	condition: CustomTaskFilterCondition;
	evaluate: ConditionEvaluator;
}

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

export function getAllowedCustomFilterOperators(
	fieldType: CustomFilterFieldType,
): readonly CustomFilterOperator[] {
	return ALLOWED_OPERATORS[fieldType] ?? STRING_OPERATORS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNoValueOperator(operator: CustomFilterOperator): boolean {
	return operator === 'exists' || operator === 'notExists';
}

function normalizeCondition(
	raw: unknown,
	tabId: string,
	index: number,
): CustomTaskFilterCondition | null {
	if (!isRecord(raw)) {
		return null;
	}

	const fieldType = raw.fieldType;
	if (typeof fieldType !== 'string' || !FIELD_TYPES.has(fieldType as CustomFilterFieldType)) {
		return null;
	}
	const typedField = fieldType as CustomFilterFieldType;
	const operator = raw.operator;
	if (
		typeof operator !== 'string' ||
		!getAllowedCustomFilterOperators(typedField).includes(
			operator as CustomFilterOperator,
		)
	) {
		return null;
	}
	const typedOperator = operator as CustomFilterOperator;

	let propertyKey: string | undefined;
	if (typedField === 'property') {
		if (typeof raw.propertyKey !== 'string' || !raw.propertyKey.trim()) {
			return null;
		}
		propertyKey = raw.propertyKey.trim();
	}

	let value = '';
	if (!isNoValueOperator(typedOperator)) {
		const rawValue = raw.value;
		if (
			typeof rawValue !== 'string' &&
			typeof rawValue !== 'number' &&
			typeof rawValue !== 'boolean'
		) {
			return null;
		}
		value = String(rawValue).trim();
		if (!value) {
			return null;
		}
		if (typedField === 'status' && !STATUS_VALUES.has(value)) {
			return null;
		}
		if (typedField === 'starred') {
			const normalizedStarred = value.toLowerCase();
			if (normalizedStarred !== 'true' && normalizedStarred !== 'false') {
				return null;
			}
			value = normalizedStarred;
		}
		if (
			typedField === 'priority' &&
			!Number.isFinite(Number(value))
		) {
			return null;
		}
	}

	return {
		id:
			typeof raw.id === 'string' && raw.id.trim()
				? raw.id
				: `${tabId}:${index}`,
		fieldType: typedField,
		...(propertyKey !== undefined ? { propertyKey } : {}),
		operator: typedOperator,
		value,
		caseSensitive: raw.caseSensitive === true,
	};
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
		const rawConditions = Array.isArray(raw.conditions) ? raw.conditions : [];
		const conditions: CustomTaskFilterCondition[] = [];
		for (let index = 0; index < rawConditions.length; index += 1) {
			const condition = normalizeCondition(
				rawConditions[index],
				id,
				index,
			);
			if (condition) {
				conditions.push(condition);
			}
		}
		if (conditions.length === 0) {
			continue;
		}
		seenIds.add(id);
		result.push({
			id,
			label: label.slice(0, CUSTOM_TASK_FILTER_LABEL_MAX_LENGTH),
			matchMode: raw.matchMode === 'any' ? 'any' : 'all',
			conditions,
		});
	}

	return result;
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

export function compileCustomTaskFilter(
	config: CustomTaskFilterTabConfig,
): (task: TaskFileEntry, props?: Record<string, unknown>) => boolean {
	const compiled: CompiledCondition[] = config.conditions.map((condition) => ({
		condition,
		evaluate: (task, props) => evaluateCondition(condition, task, props),
	}));
	const isAny = config.matchMode === 'any';

	return (task, props) => {
		if (compiled.length === 0) {
			return false;
		}
		return isAny
			? compiled.some((item) => item.evaluate(task, props))
			: compiled.every((item) => item.evaluate(task, props));
	};
}

export function matchesCustomTaskFilter(
	task: TaskFileEntry,
	config: CustomTaskFilterTabConfig,
	props?: Record<string, unknown>,
): boolean {
	return compileCustomTaskFilter(config)(task, props);
}
