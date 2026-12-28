import {
	ButtonComponent,
	Modal,
	Setting,
	TextComponent,
} from 'obsidian';
import { t } from '../lang/helpter';
import {
	TASK_PRIORITY_VALUES,
	type TaskPriorityValue,
} from '../tasks-center/task-priority';
import type { TaskNameCompletionItem } from '../tasks-center/task-name-completion';
import { TaskNameCompletionPopover } from './task-name-completion-popover';

interface TaskCreationModalOptions {
	descriptionText?: string;
	confirmButtonText?: string;
	includeNameInput?: boolean;
	/** 传入后优先级固定为该值，弹窗只读展示，不再渲染下拉框。 */
	lockedPriority?: TaskPriorityValue;
	/** 打开弹窗时「核心任务」开关的初始态；默认 false。 */
	initialStarred?: boolean;
	/** 当前项目 + 同类型的历史任务名候选；不传或空数组时不显示补全浮层。 */
	suggestions?: TaskNameCompletionItem[];
}

export interface TaskCreationModalResult {
	name: string | null;
	priority: TaskPriorityValue | null;
	starred: boolean;
}

export class TaskCreationModal extends Modal {
	private readonly titleText: string;
	private readonly placeholder: string;
	private readonly descriptionText: string;
	private readonly confirmButtonText: string;
	private readonly includeNameInput: boolean;
	private readonly lockedPriority: TaskPriorityValue | null;
	private readonly initialStarred: boolean;
	private readonly suggestions: TaskNameCompletionItem[];
	private nameInput: TextComponent | null = null;
	private nameCompletionPopover: TaskNameCompletionPopover | null = null;
	private priority: TaskPriorityValue | null = null;
	private starred = false;
	private resolvePromise:
		| ((value: TaskCreationModalResult | null) => void)
		| null = null;
	private isResolved = false;

	constructor(
		app: Modal['app'],
		titleText: string,
		placeholder: string,
		options: TaskCreationModalOptions = {},
	) {
		super(app);
		this.titleText = titleText;
		this.placeholder = placeholder;
		this.descriptionText =
			options.descriptionText ?? t('modal.defaultDescription');
		this.confirmButtonText = options.confirmButtonText ?? t('modal.confirm');
		this.includeNameInput = options.includeNameInput ?? true;
		this.lockedPriority = options.lockedPriority ?? null;
		this.initialStarred = options.initialStarred ?? false;
		this.suggestions = options.suggestions ?? [];
		this.starred = this.initialStarred;
	}

	openAndGetValue(): Promise<TaskCreationModalResult | null> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	onOpen(): void {
		this.setTitle(this.titleText);

		const descriptionEl = this.contentEl.createEl('p', {
			text: this.descriptionText,
		});
		descriptionEl.addClass('ioto-tasks-center__modal-desc');

		if (this.includeNameInput) {
			this.nameInput = new TextComponent(this.contentEl);
			this.nameInput.setPlaceholder(this.placeholder);
			this.nameInput.inputEl.addClass('ioto-tasks-center__modal-input');
			if (this.suggestions.length > 0) {
				this.nameCompletionPopover = new TaskNameCompletionPopover(
					this.nameInput.inputEl,
					{
						items: this.suggestions,
						parentScope: this.scope,
						keymap: this.app.keymap,
						onAccept: (name) => {
						this.nameInput?.setValue(name);
					},
					},
				);
			}
			this.nameInput.inputEl.focus();
			this.nameInput.inputEl.addEventListener('keydown', (event) => {
				// 中文输入法上屏中：Enter 是选词，不能提交（同 list-edit-textarea.ts:23-25）
				// eslint-disable-next-line @typescript-eslint/no-deprecated -- keyCode 229 是旧 IME 上屏的既有判据，无替代
				if (event.isComposing || event.keyCode === 229) {
					return;
				}
				// 补全浮层优先仲裁；返回 true 表示已消费，绝不走到 Enter 提交
				if (this.nameCompletionPopover?.handleKeyDown(event)) {
					return;
				}
				if (event.key === 'Enter') {
					event.preventDefault();
					this.confirm();
				}
			});
		}

		if (this.lockedPriority === null) {
			new Setting(this.contentEl)
				.setName(t('menu.category.priority'))
				.addDropdown((dropdown) => {
					dropdown.addOption('', t('modal.taskSettings.priority.none'));
					for (const priority of TASK_PRIORITY_VALUES) {
						dropdown.addOption(`${priority}`, `P${priority}`);
					}
					dropdown.setValue('');
					dropdown.onChange((value) => {
						this.priority =
							value.trim().length > 0
								? (Number(value) as TaskPriorityValue)
								: null;
					});
				});
		} else {
			this.contentEl.createEl('p', {
				cls: 'ioto-tasks-center__modal-locked-priority',
				text: t('modal.taskSettings.lockedPriority', [
					String(this.lockedPriority),
				]),
			});
		}

		new Setting(this.contentEl)
			.setName(t('view.taskCoreBadge.label'))
			.addToggle((toggle) =>
				toggle.setValue(this.initialStarred).onChange((value) => {
					this.starred = value;
				}),
			);

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.cancel'))
			.onClick(() => this.close());

		new ButtonComponent(actionsEl)
			.setButtonText(this.confirmButtonText)
			.setCta()
			.onClick(() => this.confirm());
	}

	onClose(): void {
		this.nameCompletionPopover?.destroy();
		this.nameCompletionPopover = null;
		this.contentEl.empty();
		this.resolve(null);
	}

	private confirm(): void {
		const nameValue = this.includeNameInput
			? this.nameInput?.getValue().trim() ?? ''
			: '';
		if (this.includeNameInput && nameValue.length === 0) {
			this.resolve(null);
			this.close();
			return;
		}

		this.resolve({
			name: this.includeNameInput ? nameValue : null,
			priority: this.lockedPriority ?? this.priority,
			starred: this.starred,
		});
		this.close();
	}

	private resolve(value: TaskCreationModalResult | null): void {
		if (this.isResolved) {
			return;
		}

		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
