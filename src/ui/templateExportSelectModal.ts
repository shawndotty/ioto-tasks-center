import { ButtonComponent, Modal } from 'obsidian';
import { t } from '../lang/helpter';
import type { TemplateBundleKind } from '../tasks-center/template-transfer';

export interface TemplateExportSelectItem {
	name: string;
	projects: string[];
}

export class TemplateExportSelectModal extends Modal {
	private readonly kind: TemplateBundleKind;
	private readonly templates: TemplateExportSelectItem[];
	private readonly checked = new Set<number>();
	private readonly checkboxes = new Map<number, HTMLInputElement>();
	private confirmButton: ButtonComponent | null = null;
	private resolvePromise: ((value: number[] | null) => void) | null = null;
	private isResolved = false;

	constructor(
		app: Modal['app'],
		kind: TemplateBundleKind,
		templates: TemplateExportSelectItem[],
	) {
		super(app);
		this.kind = kind;
		this.templates = templates;
	}

	openAndSelect(): Promise<number[] | null> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { templates } = this;
		this.contentEl.addClass(
			'ioto-tasks-center__template-export-select-modal',
		);
		this.setTitle(
			t(
				this.kind === 'entry'
					? 'modal.templateExportSelect.title.entry'
					: 'modal.templateExportSelect.title.batch',
			),
		);

		this.contentEl.createEl('p', {
			text: t('modal.templateExportSelect.desc', [
				String(templates.length),
			]),
			cls: 'ioto-tasks-center__modal-desc',
		});

		const toolbar = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__template-export-toolbar',
		});
		new ButtonComponent(toolbar)
			.setButtonText(t('modal.templateExportSelect.selectAll'))
			.onClick(() => this.setAllChecked(true));
		new ButtonComponent(toolbar)
			.setButtonText(t('modal.templateExportSelect.clearAll'))
			.onClick(() => this.setAllChecked(false));

		const listEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__template-export-list',
		});
		for (const [index, template] of templates.entries()) {
			const labelEl = listEl.createEl('label', {
				cls: 'ioto-tasks-center__template-export-item',
			});
			const checkbox = labelEl.createEl('input', { type: 'checkbox' });
			checkbox.checked = true;
			this.checked.add(index);
			checkbox.addEventListener('change', () => {
				if (checkbox.checked) {
					this.checked.add(index);
				} else {
					this.checked.delete(index);
				}
				this.refreshConfirmButton();
			});
			labelEl.createSpan({
				cls: 'ioto-tasks-center__template-export-name',
				text: template.name,
			});
			const projectsText =
				template.projects.length === 0
					? t('modal.templateImportPreview.allProjects')
					: t('modal.templateImportPreview.projects', [
							template.projects.join(', '),
						]);
			labelEl.createSpan({
				cls: 'ioto-tasks-center__template-export-projects',
				text: projectsText,
			});
			this.checkboxes.set(index, checkbox);
		}

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});
		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.cancel'))
			.onClick(() => this.resolveWith(null));
		this.confirmButton = new ButtonComponent(actionsEl)
			.setCta()
			.onClick(() =>
				this.resolveWith([...this.checked].sort((a, b) => a - b)),
			);
		this.refreshConfirmButton();
	}

	onClose(): void {
		this.contentEl.empty();
		this.checkboxes.clear();
		this.resolve(null);
	}

	private setAllChecked(checked: boolean): void {
		this.checked.clear();
		for (const [index, checkbox] of this.checkboxes) {
			checkbox.checked = checked;
			if (checked) {
				this.checked.add(index);
			}
		}
		this.refreshConfirmButton();
	}

	private refreshConfirmButton(): void {
		this.confirmButton?.setButtonText(
			t('modal.templateExportSelect.confirm', [
				String(this.checked.size),
			]),
		);
		this.confirmButton?.setDisabled(this.checked.size === 0);
	}

	private resolveWith(indices: number[] | null): void {
		this.resolve(indices);
		this.close();
	}

	private resolve(value: number[] | null): void {
		if (this.isResolved) {
			return;
		}
		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
