import type {
	CustomFilterFieldType,
	CustomFilterMatchMode,
	CustomFilterOperator,
	CustomTaskFilterCondition,
	CustomTaskFilterConditionGroup,
	CustomTaskFilterFilterItem,
} from '../settings-types';

export const CUSTOM_FILTER_UI_MAX_DEPTH = 3;
export const CUSTOM_FILTER_NORMALIZE_MAX_DEPTH = 8;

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

export function getAllowedCustomFilterOperators(
	fieldType: CustomFilterFieldType,
): readonly CustomFilterOperator[] {
	return ALLOWED_OPERATORS[fieldType] ?? STRING_OPERATORS;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNoValueOperator(operator: CustomFilterOperator): boolean {
	return operator === 'exists' || operator === 'notExists';
}

export function isCustomFilterGroup(
	item: unknown,
): item is CustomTaskFilterConditionGroup {
	return isRecord(item) && item.kind === 'group';
}

export function hasCustomFilterPropertyCondition(
	items: readonly CustomTaskFilterFilterItem[],
): boolean {
	return items.some((item) =>
		isCustomFilterGroup(item)
			? hasCustomFilterPropertyCondition(item.conditions)
			: item.fieldType === 'property',
	);
}

export function normalizeCondition(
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

export function normalizeFilterItems(
	rawItems: unknown,
	ownerId: string,
	depth = 1,
): CustomTaskFilterFilterItem[] {
	if (!Array.isArray(rawItems) || depth > CUSTOM_FILTER_NORMALIZE_MAX_DEPTH) {
		return [];
	}

	const result: CustomTaskFilterFilterItem[] = [];
	for (let index = 0; index < rawItems.length; index += 1) {
		const raw: unknown = rawItems[index];
		if (isCustomFilterGroup(raw)) {
			const groupId =
				typeof raw.id === 'string' && raw.id.trim()
					? raw.id
					: `${ownerId}:${index}`;
			const children = normalizeFilterItems(raw.conditions, groupId, depth + 1);
			if (children.length === 0) {
				continue;
			}
			const matchMode: CustomFilterMatchMode =
				raw.matchMode === 'any' ? 'any' : 'all';
			result.push({
				id: groupId,
				kind: 'group',
				matchMode,
				conditions: children,
			});
		} else {
			const condition = normalizeCondition(raw, ownerId, index);
			if (condition) {
				result.push(condition);
			}
		}
	}
	return result;
}

export type CustomFilterDraftValidationError =
	| 'conditionsRequired'
	| 'propertyKey'
	| 'valueRequired'
	| 'invalidValue';

export function validateCustomFilterItems(
	items: readonly CustomTaskFilterFilterItem[],
): CustomFilterDraftValidationError | null {
	if (items.length === 0) {
		return 'conditionsRequired';
	}
	for (const item of items) {
		if (isCustomFilterGroup(item)) {
			if (item.conditions.length === 0) {
				return 'conditionsRequired';
			}
			const nested = validateCustomFilterItems(item.conditions);
			if (nested) {
				return nested;
			}
			continue;
		}
		if (
			item.fieldType === 'property' &&
			!(item.propertyKey ?? '').trim()
		) {
			return 'propertyKey';
		}
		if (isNoValueOperator(item.operator)) {
			continue;
		}
		const value = String(item.value ?? '').trim();
		if (!value) {
			return 'valueRequired';
		}
		if (item.fieldType === 'priority' && !Number.isFinite(Number(value))) {
			return 'invalidValue';
		}
	}
	return null;
}
