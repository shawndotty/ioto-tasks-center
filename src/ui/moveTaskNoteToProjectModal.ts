/**
 * 任务笔记跨项目移动的**确认弹窗**（[[Plan-20261205-113955]] §P1）。
 *
 * 复用 `QuadrantProjectPickerModal` 选目标项目后，这里负责：
 * - 展示「旧路径 → 新路径（含文件名变化）」与 `Project` 多值收敛提示；
 * - 列出可解析出链笔记，**默认全不勾**，给全选 / 清空快捷按钮；
 * - 双按钮：「仅移动任务笔记」/「确认移动并同步 N 篇」。
 *
 * 不做 `Subject` / `Plan` 清空勾选项（本期明确不做，见计划 §六）。
 */

import { ButtonComponent, Modal, type App } from 'obsidian';

import { t } from '../lang/helpter';

/** 只依赖纯逻辑层的输出形状，避免 Modal 反向 import 编排模块造成值级环。 */
/** 与编排层 `OutgoingOutcome` 同形状；只复制字段，不 import 编排模块。 */
export interface OutgoingOutcomeView {
	path: string;
	outcomeType: string;
	targetPath: string;
	folderPath: string;
	conflict: boolean;
}

export interface MoveTaskNoteToProjectPlanView {
	sourcePath: string;
	targetPath: string;
	newFileName: string;
	renamed: boolean;
	projectValues: string[];
	previousProjectValues: string[];
	outgoingLinks: string[];
	outgoingOutcomes: OutgoingOutcomeView[];
}

export interface MoveTaskNoteToProjectModalOptions {
	plan: MoveTaskNoteToProjectPlanView;
	targetProject: string;
}

export interface MoveTaskNoteToProjectChoice {
	/** 用户勾选要同步改 `Project` 的出链笔记路径。 */
	selectedOutlinks: string[];
}

export class MoveTaskNoteToProjectModal extends Modal {
	private readonly options: MoveTaskNoteToProjectModalOptions;
	private readonly checked = new Set<string>();
	private readonly checkboxes = new Map<string, HTMLInputElement>();
	private syncButton: ButtonComponent | null = null;
	private resolvePromise:
		| ((value: MoveTaskNoteToProjectChoice | null) => void)
		| null = null;
	private isResolved = false;

	constructor(app: App, options: MoveTaskNoteToProjectModalOptions) {
		super(app);
		this.options = options;
	}

	openAndChoose(): Promise<MoveTaskNoteToProjectChoice | null> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { plan, targetProject } = this.options;
		this.setTitle(t('moveTaskNoteToProject.confirm.title'));

		this.contentEl.createEl('p', {
			text: t('moveTaskNoteToProject.confirm.pathChange', [
				plan.sourcePath,
				plan.targetPath,
			]),
			cls: 'ioto-tasks-center__modal-desc',
		});

		if (plan.previousProjectValues.length > 1) {
			this.contentEl.createEl('p', {
				text: t('moveTaskNoteToProject.confirm.projectMulti', [
					String(plan.previousProjectValues.length),
					targetProject,
				]),
				cls: 'ioto-tasks-center__modal-desc',
			});
		} else {
			this.contentEl.createEl('p', {
				text: t('moveTaskNoteToProject.confirm.projectChange', [
					plan.previousProjectValues[0] ?? '—',
					targetProject,
				]),
				cls: 'ioto-tasks-center__modal-desc',
			});
		}

		this.contentEl.createEl('h3', {
			text: t('moveTaskNoteToProject.confirm.outgoingTitle'),
		});
		this.contentEl.createEl('p', {
			text: t('moveTaskNoteToProject.confirm.outgoingDesc'),
			cls: 'ioto-tasks-center__modal-desc',
		});

		const links = plan.outgoingLinks;
		if (links.length === 0) {
			this.contentEl.createEl('p', {
				text: t('moveTaskNoteToProject.confirm.outgoingEmpty'),
				cls: 'ioto-tasks-center__modal-desc',
			});
		} else {
		const toolbar = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__move-outlinks-toolbar',
		});
		new ButtonComponent(toolbar)
			.setButtonText(t('moveTaskNoteToProject.confirm.selectAll'))
			.onClick(() => this.setAllChecked(true));
		new ButtonComponent(toolbar)
			.setButtonText(t('moveTaskNoteToProject.confirm.clearAll'))
			.onClick(() => this.setAllChecked(false));

		const listEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__move-outlinks-list',
		});
		for (const path of links) {
			const labelEl = listEl.createEl('label', {
				cls: 'ioto-tasks-center__move-outlinks-item',
			});
			const checkbox = labelEl.createEl('input', {
					type: 'checkbox',
				});
				checkbox.checked = false; // 默认全不勾
				checkbox.addEventListener('change', () => {
					if (checkbox.checked) {
						this.checked.add(path);
					} else {
						this.checked.delete(path);
					}
					this.refreshSyncButtonText();
				});
				labelEl.createSpan({ text: path });
				const outcome = plan.outgoingOutcomes.find((o) => o.path === path);
				if (outcome?.outcomeType) {
					labelEl.createSpan({
						cls: 'ioto-tasks-center__move-outcome-tag',
						text: t(
							'moveTaskNoteToProject.confirm.outgoingOutcomeTag',
							[outcome.outcomeType],
						),
					});
				}
				this.checkboxes.set(path, checkbox);
			}
		}

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});
		new ButtonComponent(actionsEl)
			.setButtonText(t('moveTaskNoteToProject.confirm.moveOnly'))
			.onClick(() => this.resolveWith([]));
		this.syncButton = new ButtonComponent(actionsEl)
			.setButtonText(
				t('moveTaskNoteToProject.confirm.moveAndSync', ['0']),
			)
			.setCta()
			.onClick(() => this.resolveWith([...this.checked]));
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
		this.refreshSyncButtonText();
	}

	private refreshSyncButtonText(): void {
		const outcomeCount = this.options.plan.outgoingOutcomes.filter(
			(o) => o.targetPath && this.checked.has(o.path),
		).length;
		this.syncButton?.setButtonText(
			outcomeCount > 0
				? t('moveTaskNoteToProject.confirm.moveAndSyncWithOutcomes', [
						String(this.checked.size),
						String(outcomeCount),
					])
				: t('moveTaskNoteToProject.confirm.moveAndSync', [
						String(this.checked.size),
					]),
		);
	}

	private resolveWith(selectedOutlinks: string[]): void {
		this.resolve({ selectedOutlinks });
		this.close();
	}

	private resolve(value: MoveTaskNoteToProjectChoice | null): void {
		if (this.isResolved) return;
		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
