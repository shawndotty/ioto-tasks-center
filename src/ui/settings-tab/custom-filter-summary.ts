import { getCurrentLang, t, type TranslationKey } from '../../lang/helpter';
import type {
	CustomFilterFieldType,
	CustomFilterMatchMode,
	CustomFilterOperator,
	CustomTaskFilterCondition,
	CustomTaskFilterFilterItem,
	CustomTaskFilterTabConfig,
} from '../../settings-types';
import { isCustomFilterGroup } from '../../views/task-custom-filter';

const FIELD_LABEL_KEYS: Record<CustomFilterFieldType, TranslationKey> = {
	title: 'modal.taskCustomFilter.fieldTitle',
	content: 'modal.taskCustomFilter.fieldContent',
	status: 'modal.taskCustomFilter.fieldStatus',
	priority: 'modal.taskCustomFilter.fieldPriority',
	starred: 'modal.taskCustomFilter.fieldStarred',
	property: 'modal.taskCustomFilter.fieldProperty',
};

const OPERATOR_LABEL_KEYS: Record<CustomFilterOperator, TranslationKey> = {
	contains: 'modal.taskCustomFilter.operator.contains',
	notContains: 'modal.taskCustomFilter.operator.notContains',
	equals: 'modal.taskCustomFilter.operator.equals',
	notEquals: 'modal.taskCustomFilter.operator.notEquals',
	exists: 'modal.taskCustomFilter.operator.exists',
	notExists: 'modal.taskCustomFilter.operator.notExists',
};

const STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
	todo: 'modal.taskCustomFilter.status.todo',
	'in-progress': 'modal.taskCustomFilter.status.inProgress',
	completed: 'modal.taskCustomFilter.status.completed',
	empty: 'modal.taskCustomFilter.status.empty',
};

export function getCustomFilterFieldLabel(
	fieldType: CustomFilterFieldType,
): string {
	return t(FIELD_LABEL_KEYS[fieldType] ?? FIELD_LABEL_KEYS.title);
}

export function getCustomFilterOperatorLabel(
	operator: CustomFilterOperator,
): string {
	return t(OPERATOR_LABEL_KEYS[operator] ?? OPERATOR_LABEL_KEYS.contains);
}

function formatLeafSummary(condition: CustomTaskFilterCondition): string {
	const fieldLabel =
		condition.fieldType === 'property' && condition.propertyKey
			? condition.propertyKey
			: getCustomFilterFieldLabel(condition.fieldType);
	const operatorLabel = getCustomFilterOperatorLabel(condition.operator);
	if (condition.operator === 'exists' || condition.operator === 'notExists') {
		return t('settings.taskFilterTabs.custom.summary.itemNoValue', [
			fieldLabel,
			operatorLabel,
		]);
	}
	let displayValue = condition.value;
	if (condition.fieldType === 'status' && STATUS_LABEL_KEYS[condition.value]) {
		displayValue = t(STATUS_LABEL_KEYS[condition.value] as TranslationKey);
	} else if (condition.fieldType === 'starred') {
		displayValue =
			condition.value === 'true'
				? t('modal.taskCustomFilter.starredYes')
				: t('modal.taskCustomFilter.starredNo');
	}
	return t('settings.taskFilterTabs.custom.summary.item', [
		fieldLabel,
		operatorLabel,
		displayValue,
	]);
}

function formatGroupSummary(
	items: readonly CustomTaskFilterFilterItem[],
	matchMode: CustomFilterMatchMode,
): string {
	const parts = items
		.map(formatItemSummary)
		.filter((part) => part.length > 0);
	if (parts.length === 0) {
		return '';
	}
	const separator = t(
		matchMode === 'any'
			? 'settings.taskFilterTabs.custom.summary.joinAny'
			: 'settings.taskFilterTabs.custom.summary.joinAll',
	);
	return parts.join(separator);
}

function formatItemSummary(item: CustomTaskFilterFilterItem): string {
	if (!isCustomFilterGroup(item)) {
		return formatLeafSummary(item);
	}
	if (item.conditions.length === 0) {
		return '';
	}
	const inner = formatGroupSummary(item.conditions, item.matchMode);
	if (!inner || item.conditions.length === 1) {
		return inner;
	}
	return getCurrentLang().startsWith('zh') ? `（${inner}）` : `(${inner})`;
}

export function getCustomTaskFilterSummary(
	config: CustomTaskFilterTabConfig,
): string {
	return formatGroupSummary(config.conditions, config.matchMode);
}

export function getCustomTaskFilterScopeSummary(
	config: CustomTaskFilterTabConfig,
): { descPrefix: string; fullTitle: string } | null {
	const names = config.projectNames;
	if (!names || names.length === 0) {
		return null;
	}
	if (names.length === 1) {
		const descPrefix = t('settings.taskFilterTabs.custom.scopeOne', [
			names[0] as string,
		]);
		return { descPrefix, fullTitle: descPrefix };
	}
	return {
		descPrefix: t('settings.taskFilterTabs.custom.scopeMany', [
			names[0] as string,
			String(names.length),
		]),
		fullTitle: t('settings.taskFilterTabs.custom.scopeFullTitle', [
			names.join(', '),
		]),
	};
}

export function truncateCustomFilterSummary(
	summary: string,
	maxLength = 120,
): string {
	return summary.length > maxLength
		? `${summary.slice(0, maxLength)}…`
		: summary;
}
