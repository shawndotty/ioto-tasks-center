import {
	ButtonComponent,
	DropdownComponent,
	ExtraButtonComponent,
	Modal,
	Notice,
	Setting,
	TextComponent,
	ToggleComponent,
} from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import type {
	CustomFilterFieldType,
	CustomFilterOperator,
	CustomTaskFilterCondition,
	CustomTaskFilterTabConfig,
} from '../settings-types';
import {
	createCustomTaskFilterId,
	getAllowedCustomFilterOperators,
	normalizeCustomTaskFilterTabs,
} from '../views/task-custom-filter';
import {
	getCustomFilterFieldLabel,
	getCustomFilterOperatorLabel,
} from './settings-tab/custom-filter-summary';

export interface TaskCustomFilterModalOptions {
	initialConfig?: CustomTaskFilterTabConfig;
	propertyKeySuggestions?: string[];
	getPreview?: (
		draft: CustomTaskFilterTabConfig,
	) => { count: number; total: number; projectLabel: string } | null;
	onSave: (config: CustomTaskFilterTabConfig) => Promise<void>;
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

const NO_VALUE_OPERATORS: ReadonlySet<CustomFilterOperator> = new Set([
	'exists',
	'notExists',
]);

const CASE_SENSITIVE_FIELDS: ReadonlySet<CustomFilterFieldType> = new Set([
	'title',
	'content',
	'property',
]);

let modalInstanceCounter = 0;

function createRowIdFactory(): () => string {
	let counter = 0;
	return () => {
		counter += 1;
		return `row-${counter}`;
	};
}

function defaultValueForField(fieldType: CustomFilterFieldType): string {
	if (fieldType === 'status') {
		return 'todo';
	}
	if (fieldType === 'starred') {
		return 'true';
	}
	return '';
}

export class TaskCustomFilterModal extends Modal {
	private readonly options: TaskCustomFilterModalOptions;
	private readonly draft: CustomTaskFilterTabConfig;
	private readonly nextRowId = createRowIdFactory();
	private readonly datalistId: string;
	private conditionsEl: HTMLElement | null = null;
	private previewEl: HTMLElement | null = null;
	private errorEl: HTMLElement | null = null;
	private isSubmitting = false;

	constructor(app: Modal['app'], options: TaskCustomFilterModalOptions) {
		super(app);
		this.options = options;
		this.datalistId = `ioto-tasks-center-custom-filter-props-${++modalInstanceCounter}`;
		if (options.initialConfig) {
			this.draft = JSON.parse(
				JSON.stringify(options.initialConfig),
			) as CustomTaskFilterTabConfig;
		} else {
			this.draft = {
				id: createCustomTaskFilterId(),
				label: '',
				matchMode: 'all',
				conditions: [
					{
						id: 'row-1',
						fieldType: 'title',
						operator: 'contains',
						value: '',
					},
				],
			};
			this.nextRowId();
		}
	}

	onOpen(): void {
		this.setTitle(
			t(
				this.options.initialConfig
					? 'modal.taskCustomFilter.titleEdit'
					: 'modal.taskCustomFilter.titleCreate',
			),
		);

		this.contentEl.createEl('p', {
			cls: 'ioto-tasks-center__modal-desc',
			text: t('settings.taskFilterTabs.custom.desc'),
		});

		const datalistEl = this.contentEl.createEl('datalist', {
			attr: { id: this.datalistId },
		});
		const suggestions = Array.from(
			new Set(
				(this.options.propertyKeySuggestions ?? [])
					.map((item) => item.trim())
					.filter((item) => item.length > 0),
			),
		).sort((left, right) => left.localeCompare(right));
		for (const key of suggestions) {
			datalistEl.createEl('option', { attr: { value: key } });
		}

		new Setting(this.contentEl)
			.setName(t('modal.taskCustomFilter.name'))
			.addText((input) => {
				input.setPlaceholder(
					t('modal.taskCustomFilter.namePlaceholder'),
				).setValue(this.draft.label);
				input.inputEl.maxLength = 20;
				input.inputEl.addEventListener('input', () => {
					this.draft.label = input.getValue();
					this.refreshPreview();
				});
			});

		new Setting(this.contentEl)
			.setName(t('modal.taskCustomFilter.matchMode'))
			.addDropdown((dropdown) => {
				dropdown
					.addOption(
						'all',
						t('modal.taskCustomFilter.matchAll'),
					)
					.addOption(
						'any',
						t('modal.taskCustomFilter.matchAny'),
					)
					.setValue(this.draft.matchMode)
					.onChange((value) => {
						this.draft.matchMode = value === 'any' ? 'any' : 'all';
						this.refreshPreview();
					});
			});

		this.conditionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__custom-filter-conditions',
		});
		this.renderConditions();

		const addRowEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__custom-filter-add-row',
		});
		new ButtonComponent(addRowEl)
			.setButtonText(t('modal.taskCustomFilter.addCondition'))
			.onClick(() => {
				this.draft.conditions.push({
					id: this.nextRowId(),
					fieldType: 'title',
					operator: 'contains',
					value: '',
					caseSensitive: false,
				});
				this.renderConditions();
			});

		this.previewEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__custom-filter-preview',
		});
		this.errorEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__custom-filter-error',
			attr: { role: 'alert' },
		});
		this.errorEl.hidden = true;
		this.refreshPreview();

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});
		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.taskCustomFilter.cancel'))
			.onClick(() => this.close());
		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.taskCustomFilter.save'))
			.setCta()
			.onClick(() => {
				void this.submit();
			});
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private renderConditions(): void {
		const container = this.conditionsEl;
		if (!container) {
			return;
		}
		container.empty();

		this.draft.conditions.forEach((condition, index) => {
			const rowEl = container.createDiv({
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
					this.renderConditions();
				});

			if (condition.fieldType === 'property') {
				const keyInput = new TextComponent(rowEl);
				keyInput.setPlaceholder(
					t('modal.taskCustomFilter.propertyKeyPlaceholder'),
				).setValue(condition.propertyKey ?? '');
				keyInput.inputEl.classList.add(
					'ioto-tasks-center__custom-filter-key-input',
				);
				keyInput.inputEl.setAttribute('list', this.datalistId);
				keyInput.inputEl.addEventListener('input', () => {
					condition.propertyKey = keyInput.getValue();
					this.refreshPreview();
				});
			}

			const allowedOperators = getAllowedCustomFilterOperators(
				condition.fieldType,
			);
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
					if (NO_VALUE_OPERATORS.has(condition.operator)) {
						condition.value = '';
					} else if (!condition.value) {
						condition.value = defaultValueForField(
							condition.fieldType,
						);
					}
					this.renderConditions();
				});

			if (!NO_VALUE_OPERATORS.has(condition.operator)) {
				this.renderValueControl(rowEl, condition, index);

				if (CASE_SENSITIVE_FIELDS.has(condition.fieldType)) {
					const caseLabel = t(
						'modal.taskCustomFilter.caseSensitive',
					);
					const toggleWrap = rowEl.createDiv({
						cls: 'ioto-tasks-center__custom-filter-case-toggle',
					});
					const toggle = new ToggleComponent(toggleWrap);
					toggle.setValue(condition.caseSensitive === true).onChange(
						(value) => {
							condition.caseSensitive = value;
							this.refreshPreview();
						},
					);
					toggle.toggleEl.ariaLabel = caseLabel;
					toggle.toggleEl.title = caseLabel;
				}
			}

			const removeButton = new ExtraButtonComponent(rowEl);
			const removeLabel = t('modal.taskCustomFilter.removeCondition');
			removeButton
				.setIcon('trash-2')
				.setTooltip(removeLabel)
				.setDisabled(this.draft.conditions.length <= 1)
				.onClick(() => {
					this.draft.conditions.splice(index, 1);
					this.renderConditions();
				});
			removeButton.extraSettingsEl.ariaLabel = removeLabel;
		});
		this.refreshPreview();
	}

	private renderValueControl(
		rowEl: HTMLElement,
		condition: CustomTaskFilterCondition,
		index: number,
	): void {
		if (condition.fieldType === 'status') {
			new DropdownComponent(rowEl)
				.addOptions(
					Object.fromEntries(
						STATUS_OPTIONS.map((item) => [
							item.value,
							t(item.labelKey),
						]),
					),
				)
				.setValue(condition.value || 'todo')
				.onChange((value) => {
					condition.value = value;
					this.refreshPreview();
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
					this.refreshPreview();
				});
			return;
		}

		const input = new TextComponent(rowEl);
		input.setPlaceholder(
			t('modal.taskCustomFilter.valuePlaceholder'),
		).setValue(condition.value);
		input.inputEl.addEventListener('input', () => {
			condition.value = input.getValue();
			this.refreshPreview();
		});
		input.inputEl.dataset.conditionIndex = String(index);
	}

	private validateDraftForSubmit(): string | null {
		const label = this.draft.label.trim();
		if (!label || label.length > 20) {
			return t('modal.taskCustomFilter.errorNameRequired');
		}
		if (this.draft.conditions.length === 0) {
			return t('modal.taskCustomFilter.errorConditionsRequired');
		}
		for (const condition of this.draft.conditions) {
			if (
				condition.fieldType === 'property' &&
				!(condition.propertyKey ?? '').trim()
			) {
				return t('modal.taskCustomFilter.errorPropertyKey');
			}
			if (NO_VALUE_OPERATORS.has(condition.operator)) {
				continue;
			}
			const value = String(condition.value ?? '').trim();
			if (!value) {
				return t('modal.taskCustomFilter.errorValueRequired');
			}
			if (
				condition.fieldType === 'priority' &&
				!Number.isFinite(Number(value))
			) {
				return t('modal.taskCustomFilter.errorInvalidValue');
			}
		}
		return null;
	}

	private isDraftPreviewable(): boolean {
		if (!this.draft.label.trim() || this.draft.conditions.length === 0) {
			return false;
		}
		return !this.validateDraftForSubmit();
	}

	private refreshPreview(): void {
		const previewEl = this.previewEl;
		if (!previewEl) {
			return;
		}
		if (!this.isDraftPreviewable()) {
			previewEl.setText('—');
			return;
		}

		const normalized = normalizeCustomTaskFilterTabs([
			{ ...this.draft, label: this.draft.label.trim() },
		])[0];
		if (!normalized) {
			previewEl.setText('—');
			return;
		}

		const result = this.options.getPreview?.(normalized) ?? null;
		if (!result) {
			previewEl.setText(t('modal.taskCustomFilter.previewUnavailable'));
			return;
		}
		if (!result.projectLabel && result.total === 0) {
			previewEl.setText(t('modal.taskCustomFilter.previewNoProject'));
			return;
		}
		previewEl.setText(
			t('modal.taskCustomFilter.preview', [
				result.projectLabel,
				String(result.count),
				String(result.total),
			]),
		);
	}

	private async submit(): Promise<void> {
		if (this.isSubmitting) {
			return;
		}

		const errorMessage = this.validateDraftForSubmit();
		if (errorMessage) {
			this.showError(errorMessage);
			return;
		}

		const label = this.draft.label.trim();
		const conditions = this.draft.conditions.map((condition) => ({
			...condition,
			value: NO_VALUE_OPERATORS.has(condition.operator)
				? ''
				: String(condition.value).trim(),
			...(condition.fieldType === 'property'
				? { propertyKey: (condition.propertyKey ?? '').trim() }
				: {}),
		}));
		const config = normalizeCustomTaskFilterTabs([
			{ ...this.draft, label, conditions },
		])[0];
		if (!config) {
			this.showError(t('modal.taskCustomFilter.errorConditionsRequired'));
			return;
		}

		this.hideError();
		this.isSubmitting = true;
		try {
			await this.options.onSave(config);
			this.close();
		} catch (error) {
			const message =
				error instanceof Error && error.message
					? error.message
					: t('modal.taskCustomFilter.errorInvalidValue');
			new Notice(message);
		} finally {
			this.isSubmitting = false;
		}
	}

	private showError(message: string): void {
		if (!this.errorEl) {
			return;
		}
		this.errorEl.setText(message);
		this.errorEl.hidden = false;
	}

	private hideError(): void {
		if (!this.errorEl) {
			return;
		}
		this.errorEl.hidden = true;
		this.errorEl.setText('');
	}
}
