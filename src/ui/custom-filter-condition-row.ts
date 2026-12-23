import {
	DropdownComponent,
	ExtraButtonComponent,
	TextComponent,
	ToggleComponent,
} from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import type {
	CustomFilterFieldType,
	CustomFilterOperator,
	CustomTaskFilterCondition,
} from '../settings-types';
import {
	getAllowedCustomFilterOperators,
	isNoValueOperator,
} from '../views/task-custom-filter-normalize';
import {
	getCustomFilterFieldLabel,
	getCustomFilterOperatorLabel,
} from './settings-tab/custom-filter-summary';

export interface CustomFilterConditionRowContext {
	datalistId: string;
	removeDisabled: boolean;
	path: string;
	onPreviewChanged: () => void;
	onRerender: () => void;
	onRemove: () => void;
}

const FIELD_TYPES: CustomFilterFieldType[] = [
	'title',
	'content',
	'status',
	'priority',
	'starred',
	'property',
];

const STATUS_OPTIONS: Array<{ value: string; labelKey: TranslationKey }> = [
	{ value: 'todo', labelKey: 'modal.taskCustomFilter.status.todo' },
	{ value: 'in-progress', labelKey: 'modal.taskCustomFilter.status.inProgress' },
	{ value: 'completed', labelKey: 'modal.taskCustomFilter.status.completed' },
	{ value: 'empty', labelKey: 'modal.taskCustomFilter.status.empty' },
];

const CASE_SENSITIVE_FIELDS: ReadonlySet<CustomFilterFieldType> = new Set([
	'title',
	'content',
	'property',
]);

function defaultValueForField(fieldType: CustomFilterFieldType): string {
	if (fieldType === 'status') {
		return 'todo';
	}
	if (fieldType === 'starred') {
		return 'true';
	}
	return '';
}

export function renderCustomFilterConditionRow(
	rowContainer: HTMLElement,
	condition: CustomTaskFilterCondition,
	ctx: CustomFilterConditionRowContext,
): void {
	const rowEl = rowContainer.createDiv({
		cls: 'ioto-tasks-center__custom-filter-condition',
	});

	new DropdownComponent(rowEl)
		.addOptions(
			Object.fromEntries(
				FIELD_TYPES.map((fieldType) => [
					fieldType,
					getCustomFilterFieldLabel(fieldType),
				]),
			),
		)
		.setValue(condition.fieldType)
		.onChange((value) => {
			const fieldType = value as CustomFilterFieldType;
			condition.fieldType = fieldType;
			const allowed = getAllowedCustomFilterOperators(fieldType);
			if (!allowed.includes(condition.operator)) {
				condition.operator = allowed[0] ?? 'contains';
			}
			condition.value = defaultValueForField(fieldType);
			if (fieldType !== 'property') {
				delete condition.propertyKey;
			}
			ctx.onRerender();
		});

	if (condition.fieldType === 'property') {
		const keyInput = new TextComponent(rowEl);
		keyInput
			.setPlaceholder(t('modal.taskCustomFilter.propertyKeyPlaceholder'))
			.setValue(condition.propertyKey ?? '');
		keyInput.inputEl.classList.add(
			'ioto-tasks-center__custom-filter-key-input',
		);
		keyInput.inputEl.setAttribute('list', ctx.datalistId);
		keyInput.inputEl.addEventListener('input', () => {
			condition.propertyKey = keyInput.getValue();
			ctx.onPreviewChanged();
		});
	}

	const allowedOperators = getAllowedCustomFilterOperators(condition.fieldType);
	new DropdownComponent(rowEl)
		.addOptions(
			Object.fromEntries(
				allowedOperators.map((operator) => [
					operator,
					getCustomFilterOperatorLabel(operator),
				]),
			),
		)
		.setValue(condition.operator)
		.onChange((value) => {
			condition.operator = value as CustomFilterOperator;
			if (isNoValueOperator(condition.operator)) {
				condition.value = '';
			} else if (!condition.value) {
				condition.value = defaultValueForField(condition.fieldType);
			}
			ctx.onRerender();
		});

	if (!isNoValueOperator(condition.operator)) {
		renderValueControl(rowEl, condition, ctx);

		if (CASE_SENSITIVE_FIELDS.has(condition.fieldType)) {
			const caseLabel = t('modal.taskCustomFilter.caseSensitive');
			const toggleWrap = rowEl.createDiv({
				cls: 'ioto-tasks-center__custom-filter-case-toggle',
			});
			const toggle = new ToggleComponent(toggleWrap);
			toggle.setValue(condition.caseSensitive === true).onChange((value) => {
				condition.caseSensitive = value;
				ctx.onPreviewChanged();
			});
			toggle.toggleEl.ariaLabel = caseLabel;
			toggle.toggleEl.title = caseLabel;
		}
	}

	const removeButton = new ExtraButtonComponent(rowEl);
	const removeLabel = t('modal.taskCustomFilter.removeCondition');
	removeButton
		.setIcon('trash-2')
		.setTooltip(removeLabel)
		.setDisabled(ctx.removeDisabled)
		.onClick(() => ctx.onRemove());
	removeButton.extraSettingsEl.ariaLabel = removeLabel;
}

function renderValueControl(
	rowEl: HTMLElement,
	condition: CustomTaskFilterCondition,
	ctx: CustomFilterConditionRowContext,
): void {
	if (condition.fieldType === 'status') {
		new DropdownComponent(rowEl)
			.addOptions(
				Object.fromEntries(
					STATUS_OPTIONS.map((item) => [item.value, t(item.labelKey)]),
				),
			)
			.setValue(condition.value || 'todo')
			.onChange((value) => {
				condition.value = value;
				ctx.onPreviewChanged();
			});
		return;
	}

	if (condition.fieldType === 'starred') {
		new DropdownComponent(rowEl)
			.addOption('true', t('modal.taskCustomFilter.starredYes'))
			.addOption('false', t('modal.taskCustomFilter.starredNo'))
			.setValue(condition.value || 'true')
			.onChange((value) => {
				condition.value = value;
				ctx.onPreviewChanged();
			});
		return;
	}

	const input = new TextComponent(rowEl);
	input
		.setPlaceholder(t('modal.taskCustomFilter.valuePlaceholder'))
		.setValue(condition.value);
	input.inputEl.addEventListener('input', () => {
		condition.value = input.getValue();
		ctx.onPreviewChanged();
	});
	input.inputEl.dataset.conditionPath = ctx.path;
	input.inputEl.dataset.conditionIndex = ctx.path.split('.').pop() ?? '0';
}
