import { ButtonComponent, Modal } from 'obsidian';
import { t, type TranslationKey } from '../lang/helpter';
import type {
	TemplateBundleKind,
	TemplateImportIssue,
	TemplateImportPlan,
} from '../tasks-center/template-transfer';

type PreviewTemplate = { name: string; projects: string[] };

export class TemplateImportPreviewModal extends Modal {
	private readonly kind: TemplateBundleKind;
	private readonly plan: TemplateImportPlan<PreviewTemplate>;
	private resolvePromise: ((value: boolean) => void) | null = null;
	private isResolved = false;

	constructor(
		app: Modal['app'],
		kind: TemplateBundleKind,
		plan: TemplateImportPlan<PreviewTemplate>,
	) {
		super(app);
		this.kind = kind;
		this.plan = plan;
	}

	openAndConfirm(): Promise<boolean> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	onOpen(): void {
		this.contentEl.addClass('ioto-tasks-center__template-import-preview-modal');
		this.setTitle(
			t(
				this.kind === 'entry'
					? 'modal.templateImportPreview.title.entry'
					: 'modal.templateImportPreview.title.batch',
			),
		);

		this.contentEl.createEl('p', {
			text: t('modal.templateImportPreview.overview', [
				String(this.plan.added),
				String(this.plan.skippedDuplicates),
				String(this.plan.renamed.length),
				String(this.plan.invalid.length),
			]),
			cls: 'ioto-tasks-center__modal-desc',
		});

		if (this.plan.incoming.length > 0) {
			const addedItems = this.plan.incoming.map((template) => {
				const rename = this.plan.renamed.find(
					(item) => item.to === template.name,
				);
				const nameText = rename
					? t('modal.templateImportPreview.renamedItem', [
							rename.from,
							rename.to,
						])
					: template.name;
				const projectsText =
					template.projects.length === 0
						? t('modal.templateImportPreview.allProjects')
						: t('modal.templateImportPreview.projects', [
								template.projects.join(', '),
							]);
				return t('modal.templateImportPreview.addedItem', [
					nameText,
					projectsText,
				]);
			});
			this.renderList('modal.templateImportPreview.addedHeading', addedItems);
		}

		if (this.plan.skippedDuplicateItems.length > 0) {
			this.renderIssueList(
				'modal.templateImportPreview.skippedHeading',
				this.plan.skippedDuplicateItems,
			);
		}

		if (this.plan.invalid.length > 0) {
			this.renderIssueList(
				'modal.templateImportPreview.invalidHeading',
				this.plan.invalid,
			);
		}

		if (this.plan.missingProjects.length > 0) {
			this.contentEl.createEl('p', {
				text: t('modal.templateImportPreview.missingProjectsWarning', [
					this.plan.missingProjects.join(', '),
				]),
				cls: 'ioto-tasks-center__template-import-warning',
			});
		}

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.cancel'))
			.onClick(() => this.close());

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.templateImportPreview.confirm'))
			.setCta()
			.onClick(() => this.confirm());
	}

	onClose(): void {
		this.contentEl.empty();
		this.resolve(false);
	}

	private renderList(headingKey: TranslationKey, items: string[]): void {
		this.contentEl.createEl('h4', { text: t(headingKey) });
		const listEl = this.contentEl.createEl('ul', {
			cls: 'ioto-tasks-center__template-import-list',
		});
		for (const item of items) {
			listEl.createEl('li', { text: item });
		}
	}

	private renderIssueList(
		headingKey: TranslationKey,
		issues: TemplateImportIssue[],
	): void {
		const items = issues.map((issue) => {
			const name =
				issue.name || t('modal.templateImportPreview.unnamedTemplate');
			return t('modal.templateImportPreview.indexedItem', [
				String(issue.index + 1),
				name,
			]);
		});
		this.renderList(headingKey, items);
	}

	private confirm(): void {
		this.resolve(true);
		this.close();
	}

	private resolve(value: boolean): void {
		if (this.isResolved) {
			return;
		}
		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
