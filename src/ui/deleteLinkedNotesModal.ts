/**
 * 删除条目时「同时删除笔记」的多链接勾选弹窗。
 *
 * 骨架照搬 `MoveTaskNoteToProjectModal`，但语义相反：
 * - 用户已明确点了「同时删除笔记」，这里只是**缩小**范围 → 默认全选；
 * - 取消 / X / Esc 返回 null，保留 pending 遮罩让用户还能改点「确认删除」。
 *
 * 这里只复制候选字段、不 import 编排模块，避免 UI → 编排的值级环。
 */

import { ButtonComponent, Modal, type App } from 'obsidian';

import { t } from '../lang/helpter';

export interface DeleteLinkedNoteView {
	path: string;
	basename: string;
	linktext: string;
}

export interface DeleteLinkedNotesModalOptions {
	files: DeleteLinkedNoteView[];
}

export class DeleteLinkedNotesModal extends Modal {
	private readonly options: DeleteLinkedNotesModalOptions;
	private readonly checked = new Set<string>();
	private readonly checkboxes = new Map<string, HTMLInputElement>();
	private confirmButton: ButtonComponent | null = null;
	private resolvePromise: ((value: string[] | null) => void) | null = null;
	private isResolved = false;

	constructor(app: App, options: DeleteLinkedNotesModalOptions) {
		super(app);
		this.options = options;
	}

	openAndChoose(): Promise<string[] | null> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { files } = this.options;
		this.setTitle(t('view.iotoTaskView.deleteConfirm.modalTitle'));
		this.contentEl.createEl('p', {
			text: t('view.iotoTaskView.deleteConfirm.modalDesc', [String(files.length)]),
			cls: 'ioto-tasks-center__modal-desc',
		});

		const toolbar = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__move-outlinks-toolbar',
		});
		new ButtonComponent(toolbar)
			.setButtonText(t('view.iotoTaskView.deleteConfirm.selectAll'))
			.onClick(() => this.setAllChecked(true));
		new ButtonComponent(toolbar)
			.setButtonText(t('view.iotoTaskView.deleteConfirm.clearAll'))
			.onClick(() => this.setAllChecked(false));

		const listEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__move-outlinks-list',
		});
		for (const file of files) {
			const labelEl = listEl.createEl('label', {
				cls: 'ioto-tasks-center__move-outlinks-item',
			});
			const checkbox = labelEl.createEl('input', { type: 'checkbox' });
			checkbox.checked = true; // 默认全选（回收站可恢复）
			this.checked.add(file.path);
			checkbox.addEventListener('change', () => {
				if (checkbox.checked) {
					this.checked.add(file.path);
				} else {
					this.checked.delete(file.path);
				}
				this.refreshConfirmButtonText();
			});
			labelEl.createSpan({
				cls: 'ioto-tasks-center__delete-note-name',
				text: file.basename,
			});
			labelEl.createSpan({
				cls: 'ioto-tasks-center__delete-note-path',
				text: file.path,
			});
			this.checkboxes.set(file.path, checkbox);
		}

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});
		new ButtonComponent(actionsEl)
			.setButtonText(t('view.iotoTaskView.deleteConfirm.modalCancel'))
			.onClick(() => this.resolveWith(null));
		this.confirmButton = new ButtonComponent(actionsEl)
			.setCta()
			.onClick(() => this.resolveWith([...this.checked]));
		this.refreshConfirmButtonText();
	}

	onClose(): void {
		this.contentEl.empty();
		this.checkboxes.clear();
		this.resolve(null);
	}

	private setAllChecked(checked: boolean): void {
		this.checked.clear();
		for (const [path, checkbox] of this.checkboxes) {
			checkbox.checked = checked;
			if (checked) {
				this.checked.add(path);
			}
		}
		this.refreshConfirmButtonText();
	}

	private refreshConfirmButtonText(): void {
		this.confirmButton?.setButtonText(
			t('view.iotoTaskView.deleteConfirm.modalConfirm', [
				String(this.checked.size),
			]),
		);
	}

	private resolveWith(paths: string[] | null): void {
		this.resolve(paths);
		this.close();
	}

	private resolve(value: string[] | null): void {
		if (this.isResolved) {
			return;
		}
		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
