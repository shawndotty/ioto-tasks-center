import { t, type TranslationKey } from '../../lang/helpter';
import type {
	CustomFilterFieldType,
	CustomFilterOperator,
	CustomTaskFilterTabConfig,
} from '../../settings-types';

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

export function getCustomTaskFilterSummary(
	config: CustomTaskFilterTabConfig,
): string {
	const parts = config.conditions.map((condition) => {
		const fieldLabel =
			condition.fieldType === 'property' && condition.propertyKey
				? condition.propertyKey
				: getCustomFilterFieldLabel(condition.fieldType);
		const operatorLabel = getCustomFilterOperatorLabel(condition.operator);
		if (
			condition.operator === 'exists' ||
			condition.operator === 'notExists'
		) {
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
	});

	const separator = t(
		config.matchMode === 'any'
			? 'settings.taskFilterTabs.custom.summary.joinAny'
			: 'settings.taskFilterTabs.custom.summary.joinAll',
	);
	return parts.join(separator);
}
