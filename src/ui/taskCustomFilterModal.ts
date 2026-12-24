import { ButtonComponent, Modal, Notice, Setting } from 'obsidian';

import { t } from '../lang/helpter';
import type { CustomTaskFilterTabConfig } from '../settings-types';
import {
	createCustomTaskFilterId,
	normalizeCustomTaskFilterTabs,
} from '../views/task-custom-filter';
import {
	validateCustomFilterItems,
	type CustomFilterDraftValidationError,
} from '../views/task-custom-filter-normalize';
import {
	renderCustomFilterAddBar,
	renderCustomFilterItems,
	type CustomFilterGroupEditorContext,
} from './custom-filter-group-editor';

export interface TaskCustomFilterModalOptions {
	initialConfig?: CustomTaskFilterTabConfig;
	propertyKeySuggestions?: string[];
	projectOptions?: string[];
	currentProjectName?: string | null;
	getPreview?: (
		draft: CustomTaskFilterTabConfig,
	) => { count: number; total: number; projectLabel: string } | null;
	onSave: (config: CustomTaskFilterTabConfig) => Promise<void>;
}

let modalInstanceCounter = 0;

export class TaskCustomFilterModal extends Modal {
	private readonly options: TaskCustomFilterModalOptions;
	private readonly draft: CustomTaskFilterTabConfig;
	private readonly datalistId: string;
	private idCounter = 1;
	private conditionsEl: HTMLElement | null = null;
	private addRowEl: HTMLElement | null = null;
	private scopeMode: 'all' | 'custom';
	private projectsEl: HTMLElement | null = null;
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
			this.idCounter = this.findInitialIdCounter();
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
		}
		this.scopeMode = this.draft.projectNames?.length ? 'custom' : 'all';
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
			.setName(t('modal.taskCustomFilter.projectScope'))
			.addDropdown((dropdown) => {
				dropdown
					.addOption(
						'all',
						t('modal.taskCustomFilter.projectScopeAll'),
					)
					.addOption(
						'custom',
						t('modal.taskCustomFilter.projectScopeCustom'),
					)
					.setValue(this.scopeMode)
					.onChange((value) => {
						if (value === 'custom') {
							this.scopeMode = 'custom';
							if (
								!this.draft.projectNames?.length &&
								this.options.currentProjectName
							) {
								this.draft.projectNames = [
									this.options.currentProjectName,
								];
							}
						} else {
							this.scopeMode = 'all';
							this.draft.projectNames = undefined;
						}
						this.renderProjectCheckboxes();
						this.hideError();
						this.refreshPreview();
					});
			});

		this.projectsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__custom-filter-projects',
		});
		this.renderProjectCheckboxes();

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
		this.addRowEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__custom-filter-add-row',
		});
		this.renderConditions();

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

	private findInitialIdCounter(): number {
		let max = 1;
		const visit = (items: CustomTaskFilterTabConfig['conditions']): void => {
			for (const item of items) {
				const match = /^(?:row|group)-(\d+)$/.exec(item.id);
				if (match) {
					max = Math.max(max, Number(match[1]));
				}
				if ('conditions' in item && Array.isArray(item.conditions)) {
					visit(item.conditions);
				}
			}
		};
		visit(this.draft.conditions);
		return max;
	}

	private getGroupEditorContext(): CustomFilterGroupEditorContext {
		return {
			datalistId: this.datalistId,
			nextItemId: (kind) =>
				kind === 'group'
					? `group-${++this.idCounter}`
					: `row-${++this.idCounter}`,
			onStructureChanged: () => this.renderConditions(),
			onPreviewChanged: () => this.refreshPreview(),
		};
	}

	private renderConditions(): void {
		const container = this.conditionsEl;
		if (!container) {
			return;
		}
		const ctx = this.getGroupEditorContext();
		renderCustomFilterItems(container, this.draft, 1, ctx);
		if (this.addRowEl) {
			renderCustomFilterAddBar(this.addRowEl, this.draft, 1, ctx);
		}
		this.refreshPreview();
	}

	private renderProjectCheckboxes(): void {
		const projectsEl = this.projectsEl;
		if (!projectsEl) {
			return;
		}
		projectsEl.empty();
		if (this.scopeMode !== 'custom') {
			projectsEl.hidden = true;
			return;
		}
		projectsEl.hidden = false;
		const names = Array.from(new Set(this.options.projectOptions ?? []));
		for (const name of names) {
			const labelEl = projectsEl.createEl('label', {
				cls: 'ioto-tasks-center__custom-filter-project-item',
			});
			const checkbox = labelEl.createEl('input', { type: 'checkbox' });
			checkbox.checked = (this.draft.projectNames ?? []).includes(name);
			checkbox.addEventListener('change', () => {
				const next = [...(this.draft.projectNames ?? [])];
				const idx = next.indexOf(name);
				if (checkbox.checked && idx === -1) {
					next.push(name);
				} else if (!checkbox.checked && idx !== -1) {
					next.splice(idx, 1);
				}
				this.draft.projectNames = next.length > 0 ? next : undefined;
				this.hideError();
				this.refreshPreview();
			});
			labelEl.createSpan({ text: name });
		}
	}

	private validateDraftForSubmit(): string | null {
		const label = this.draft.label.trim();
		if (!label || label.length > 20) {
			return t('modal.taskCustomFilter.errorNameRequired');
		}
		if (this.scopeMode === 'custom' && !this.draft.projectNames?.length) {
			return t('modal.taskCustomFilter.errorProjectRequired');
		}
		const error: CustomFilterDraftValidationError | null =
			validateCustomFilterItems(this.draft.conditions);
		if (!error) {
			return null;
		}
		const messages: Record<CustomFilterDraftValidationError, string> = {
			conditionsRequired: t('modal.taskCustomFilter.errorConditionsRequired'),
			propertyKey: t('modal.taskCustomFilter.errorPropertyKey'),
			valueRequired: t('modal.taskCustomFilter.errorValueRequired'),
			invalidValue: t('modal.taskCustomFilter.errorInvalidValue'),
		};
		return messages[error];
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
		const names = normalized.projectNames;
		if (names?.length && !names.includes(result.projectLabel)) {
			previewEl.setText(
				t('modal.taskCustomFilter.previewOutOfScope', [
					result.projectLabel,
					String(result.count),
					String(result.total),
				]),
			);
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

		const config = normalizeCustomTaskFilterTabs([
			{ ...this.draft, label: this.draft.label.trim() },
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
