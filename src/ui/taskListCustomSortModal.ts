import {
	ButtonComponent,
	DropdownComponent,
	Modal,
	Notice,
	TextComponent,
} from 'obsidian';

import { t } from '../lang/helpter';
import {
	getTaskListCustomSortDirectionOptions,
	isTaskListCustomSortDirection,
} from '../settings-options';
import type { TaskListCustomSortDirection } from '../settings-types';

export interface TaskListCustomSortModalOptions {
	initialProperty: string;
	initialDirection: TaskListCustomSortDirection;
	/** 保存回调：属性名为空串表示清除自定义属性排序。 */
	onSave: (
		property: string,
		direction: TaskListCustomSortDirection,
	) => Promise<void> | void;
}

/**
 * 任务列表「自定义属性排序」配置弹窗（[[Plan-20261221-211223]] M4）。
 *
 * 只负责收集属性名与方向；写盘走调用方传入的 `onSave`（视图宿主 updater），
 * 与 `taskNameModal` 一样不直接依赖视图模块。
 */
export class TaskListCustomSortModal extends Modal {
	private readonly initialProperty: string;
	private readonly initialDirection: TaskListCustomSortDirection;
	private readonly onSave: TaskListCustomSortModalOptions['onSave'];
	private propertyInput: TextComponent | null = null;
	private directionSelect: DropdownComponent | null = null;
	private isSubmitting = false;

	constructor(app: Modal['app'], options: TaskListCustomSortModalOptions) {
		super(app);
		this.initialProperty = options.initialProperty;
		this.initialDirection = options.initialDirection;
		this.onSave = options.onSave;
	}

	onOpen(): void {
		this.setTitle(t('modal.taskListCustomSort.title'));

		const descriptionEl = this.contentEl.createEl('p', {
			text: t('modal.taskListCustomSort.desc'),
		});
		descriptionEl.addClass('ioto-tasks-center__modal-desc');

		const rowEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-inline-row',
		});

		this.propertyInput = new TextComponent(rowEl);
		this.propertyInput.setPlaceholder(
			t('modal.taskListCustomSort.placeholder'),
		);
		this.propertyInput.inputEl.addClass('ioto-tasks-center__modal-input');
		if (this.initialProperty) {
			this.propertyInput.setValue(this.initialProperty);
		}
		this.propertyInput.inputEl.addEventListener('keydown', (event) => {
			if (event.key === 'Enter') {
				event.preventDefault();
				void this.submit(this.getPropertyValue());
			}
		});

		this.directionSelect = new DropdownComponent(rowEl);
		const directionOptions = getTaskListCustomSortDirectionOptions();
		for (const [value, label] of Object.entries(directionOptions)) {
			this.directionSelect.addOption(value, label);
		}
		this.directionSelect.setValue(this.initialDirection);
		this.directionSelect.selectEl.addClass('ioto-tasks-center__modal-input');

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.taskListCustomSort.cancel'))
			.onClick(() => this.close());

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.taskListCustomSort.clear'))
			.onClick(() => {
				void this.submit('');
			});

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.taskListCustomSort.save'))
			.setCta()
			.onClick(() => {
				void this.submit(this.getPropertyValue());
			});

		this.propertyInput.inputEl.focus();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private getPropertyValue(): string {
		return this.propertyInput?.getValue() ?? '';
	}

	private getDirectionValue(): TaskListCustomSortDirection {
		const value = this.directionSelect?.getValue() ?? 'asc';
		return isTaskListCustomSortDirection(value) ? value : 'asc';
	}

	private async submit(rawProperty: string): Promise<void> {
		if (this.isSubmitting) {
			return;
		}

		this.isSubmitting = true;
		try {
			await this.onSave(rawProperty.trim(), this.getDirectionValue());
			this.close();
		} catch (error) {
			const message =
				error instanceof Error
					? error.message
					: t('view.notice.updateTaskSortFailed');
			new Notice(message);
		} finally {
			this.isSubmitting = false;
		}
	}
}
