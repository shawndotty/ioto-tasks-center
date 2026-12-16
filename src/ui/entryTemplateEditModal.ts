import {
	ButtonComponent,
	Modal,
	Notice,
	Platform,
	Setting,
	TextComponent,
	TextAreaComponent,
} from 'obsidian';
import { t } from '../lang/helpter';
import { collectEntryTemplateCommandSources } from '../tasks-center/entry-template-command-sources';
import type { ListMarker } from '../tasks-center/list-edit-ops';
import { splitProjectScopeLines } from '../tasks-center/project-scope-completion';
import type { EntryTemplateCompletionSources } from '../tasks-center/task-entry-template-completion';
import {
	createEntryTemplateId,
	extractEntryTemplateVariables,
	isEntryTemplateValid,
	type TaskEntryTemplate,
} from '../tasks-center/task-entry-template';
import { EntryTemplateCompletionPopover } from './entry-template-completion-popover';
import { EntryTemplateHelpModal } from './entry-template-help-modal';
import { EntryTemplateSyntaxPanel } from './entry-template-syntax-panel';
import { bindListMarkdownEditing } from './list-edit-textarea';
import { ProjectScopeCompletionPopover } from './project-scope-completion-popover';
import {
	focusTextAreaAtEnd,
	resolveCreateSeedContent,
} from './template-create-seed';

/** 内容区的列表标记：编辑接管与新建预填共用，避免两处各写一份。 */
const CONTENT_MARKER: ListMarker = '- [ ] ';

/**
 * 编辑弹窗的三种打开方式：新建 / 编辑 / 复制。
 * 「复制」由外部先生成新 id 并预填名称，弹窗本身只负责改名与确认。
 */
export type TemplateEditMode = 'create' | 'edit' | 'duplicate';

/**
 * 新增 / 编辑一条「条目模板」。
 * 字段：名称 / 说明（可选）/ 项目范围（多行文本，空 = 所有项目）/ 模板正文（多行）。
 */
export class EntryTemplateEditModal extends Modal {
	private readonly existing: TaskEntryTemplate | null;
	private readonly availableProjects: string[];
	private readonly mode: TemplateEditMode;
	private name = '';
	private description = '';
	private projects: string[] = [];
	private content = '';
	private resolvePromise: ((value: TaskEntryTemplate | null) => void) | null =
		null;
	private isResolved = false;
	private completionPopover: EntryTemplateCompletionPopover | null = null;
	private projectsPopover: ProjectScopeCompletionPopover | null = null;
	private syntaxPanel: EntryTemplateSyntaxPanel | null = null;
	private previewTimer: number | null = null;

	constructor(
		app: Modal['app'],
		existing: TaskEntryTemplate | null,
		availableProjects: string[] = [],
		mode: TemplateEditMode = existing === null ? 'create' : 'edit',
	) {
		super(app);
		this.existing = existing;
		this.availableProjects = availableProjects;
		this.mode = mode;
		this.name = existing?.name ?? '';
		this.description = existing?.description ?? '';
		this.projects = existing ? [...existing.projects] : [];
		this.content = existing?.content ?? '';
	}

	openAndGetValue(): Promise<TaskEntryTemplate | null> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	onOpen(): void {
		this.contentEl.addClass('ioto-tasks-center__entry-template-edit-modal');
		const titleKey =
			this.mode === 'duplicate'
				? 'settings.entryTemplates.editModal.title.duplicate'
				: this.mode === 'create'
					? 'settings.entryTemplates.editModal.title.new'
					: 'settings.entryTemplates.editModal.title.edit';
		this.setTitle(t(titleKey));

		new Setting(this.contentEl)
			.setName(t('settings.entryTemplates.editModal.name'))
			.addText((text: TextComponent) => {
				text.setValue(this.name);
				text.onChange((value) => {
					this.name = value;
				});
			});

		new Setting(this.contentEl)
			.setName(t('settings.entryTemplates.editModal.description'))
			.addText((text: TextComponent) => {
				text.setValue(this.description);
				text.onChange((value) => {
					this.description = value;
				});
			});

		new Setting(this.contentEl)
			.setName(t('settings.entryTemplates.editModal.projects'))
			.setDesc(t('settings.entryTemplates.editModal.projectsDesc'))
			.addTextArea((textArea: TextAreaComponent) => {
				textArea.setValue(this.projects.join('\n'));
				textArea.setPlaceholder(
					this.availableProjects.length > 0
						? this.availableProjects.slice(0, 3).join('\n')
						: t(
								'settings.entryTemplates.editModal.projectsPlaceholder',
							),
				);
				textArea.inputEl.rows = 3;
				textArea.onChange((value) => {
					this.projects = splitProjectScopeLines(value);
				});
				if (this.availableProjects.length > 0) {
					this.projectsPopover = new ProjectScopeCompletionPopover(
						textArea.inputEl,
						{
							availableProjects: this.availableProjects,
							onAccept: (value) => {
								this.projects = splitProjectScopeLines(value);
							},
							parentScope: this.scope,
							keymap: this.app.keymap,
						},
					);
				}
			});

		const contentSetting = new Setting(this.contentEl)
			.setName(t('settings.entryTemplates.editModal.content'))
			.setDesc(t('settings.entryTemplates.editModal.contentHint'))
			.setClass('ioto-tasks-center__batch-template-content-setting');
		let contentInputEl: HTMLTextAreaElement | null = null;
		contentSetting.addTextArea((textArea: TextAreaComponent) => {
			textArea.setValue(this.content);
			textArea.setPlaceholder(
				t('settings.entryTemplates.editModal.contentPlaceholder'),
			);
			contentInputEl = textArea.inputEl;
			// 先绑定补全层、再绑定列表编辑：浮层打开时按键优先归补全
			this.completionPopover = new EntryTemplateCompletionPopover(
				textArea.inputEl,
				{
					getSources: () => this.getCompletionSources(),
				},
			);
			bindListMarkdownEditing(textArea.inputEl, CONTENT_MARKER);
			const seed = resolveCreateSeedContent(
				this.mode,
				this.content,
				CONTENT_MARKER,
			);
			if (seed !== null) {
				// `setValue` 不保证触发 onChange，状态必须自己同步，
				// 否则「确认」时校验读到的是空内容
				this.content = seed;
				textArea.setValue(seed);
				focusTextAreaAtEnd(textArea.inputEl, seed.length);
			}
			textArea.onChange((value) => {
				this.content = value;
				this.schedulePreviewRefresh();
			});
		});

		const panelContainerEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-panel',
		});
		if (contentInputEl) {
			this.syntaxPanel = new EntryTemplateSyntaxPanel({
				containerEl: panelContainerEl,
				textArea: contentInputEl,
				onOpenHelp: () => {
					new EntryTemplateHelpModal(this.app).open();
				},
			});
			this.syntaxPanel.refreshPreview(this.content);
		}

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.cancel'))
			.onClick(() => this.close());

		new ButtonComponent(actionsEl)
			.setButtonText(t('modal.confirm'))
			.setCta()
			.onClick(() => this.confirm());
	}

	onClose(): void {
		if (this.previewTimer !== null) {
			window.clearTimeout(this.previewTimer);
			this.previewTimer = null;
		}
		this.completionPopover?.destroy();
		this.completionPopover = null;
		this.projectsPopover?.destroy();
		this.projectsPopover = null;
		this.syntaxPanel = null;
		this.contentEl.empty();
		this.resolve(null);
	}

	private schedulePreviewRefresh(): void {
		if (this.previewTimer !== null) {
			window.clearTimeout(this.previewTimer);
		}
		this.previewTimer = window.setTimeout(() => {
			this.previewTimer = null;
			this.syntaxPanel?.refreshPreview(this.content);
		}, 200);
	}

	private async getCompletionSources(): Promise<EntryTemplateCompletionSources> {
		let snapshot: {
			commands: Array<{ id: string; name: string }>;
			hotkeys: Array<{
				spec: string;
				commandId: string;
				commandName: string;
			}>;
		} = { commands: [], hotkeys: [] };
		try {
			snapshot = await collectEntryTemplateCommandSources(this.app);
		} catch (error) {
			console.error(
				'[ioto-tasks-center] failed to collect entry template command sources',
				error,
			);
		}
		const customVariables = extractEntryTemplateVariables(
			this.content,
		).map((variable) => variable.name);
		return {
			commands: snapshot.commands,
			hotkeys: snapshot.hotkeys,
			customVariables,
			isMac: Platform.isMacOS === true,
		};
	}

	private confirm(): void {
		const candidate: TaskEntryTemplate = {
			id: this.existing?.id ?? createEntryTemplateId(),
			name: this.name.trim(),
			content: this.content,
			projects: this.projects,
		};
		const description = this.description.trim();
		if (description.length > 0) {
			candidate.description = description;
		}

		if (!isEntryTemplateValid(candidate)) {
			new Notice(t('settings.entryTemplates.editModal.invalid'));
			return;
		}

		this.resolve(candidate);
		this.close();
	}

	private resolve(value: TaskEntryTemplate | null): void {
		if (this.isResolved) {
			return;
		}
		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
