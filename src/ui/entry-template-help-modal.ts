/**
 * 条目模板「完整语法说明」只读帮助弹窗（[[Plan-20261215-142819]] §二.6）。
 *
 * 内容由语法元数据 + 三语文案结构化渲染，与用户指南章节保持一致，不引入网络访问。
 */

import { Modal } from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import {
	ENTRY_TEMPLATE_KEY_SPECS,
	getEntryTemplateKeyToken,
	getEntryTemplateVariableChips,
} from '../tasks-center/entry-template-syntax-meta';
import type { EntryTemplateCommandKind } from '../tasks-center/task-entry-template-command';

export class EntryTemplateHelpModal extends Modal {
	onOpen(): void {
		this.setTitle(t('settings.entryTemplates.syntax.help.title'));
		this.contentEl.addClass('ioto-tasks-center__entry-template-help-modal');
		this.contentEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.help.intro'),
		});

		this.renderBasics();
		this.renderVariables();
		this.renderCommands();
		this.renderActions();
		this.renderKeys();
		this.renderLimits();

		const actionsEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__modal-actions',
		});
		const closeButtonEl = actionsEl.createEl('button', {
			cls: 'mod-cta',
			text: t('settings.entryTemplates.syntax.help.close'),
		});
		closeButtonEl.type = 'button';
		closeButtonEl.addEventListener('click', () => {
			this.close();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private createSection(title: string): HTMLElement {
		const sectionEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-help-section',
		});
		sectionEl.createEl('h3', { text: title });
		return sectionEl;
	}

	private createRuleList(
		parentEl: HTMLElement,
		keys: readonly TranslationKey[],
	): void {
		const listEl = parentEl.createEl('ul', {
			cls: 'ioto-tasks-center__entry-template-rules',
		});
		for (const key of keys) {
			listEl.createEl('li', { text: t(key) });
		}
	}

	private createSyntaxTable(
		parentEl: HTMLElement,
		rows: ReadonlyArray<{ syntax: string; meaning: string }>,
	): void {
		const tableEl = parentEl.createEl('table', {
			cls: 'ioto-tasks-center__entry-template-help-table',
		});
		const headRowEl = tableEl.createEl('thead').createEl('tr');
		headRowEl.createEl('th', {
			text: t('settings.entryTemplates.syntax.help.columnSyntax'),
		});
		headRowEl.createEl('th', {
			text: t('settings.entryTemplates.syntax.help.columnMeaning'),
		});
		const bodyEl = tableEl.createEl('tbody');
		for (const row of rows) {
			const rowEl = bodyEl.createEl('tr');
			rowEl.createEl('td').createEl('code', { text: row.syntax });
			rowEl.createEl('td', { text: row.meaning });
		}
	}

	private renderBasics(): void {
		const sectionEl = this.createSection(
			t('settings.entryTemplates.syntax.help.basicsTitle'),
		);
		this.createRuleList(sectionEl, [
			'settings.entryTemplates.syntax.group.basics.rule1',
			'settings.entryTemplates.syntax.group.basics.rule2',
			'settings.entryTemplates.syntax.group.basics.rule3',
			'settings.entryTemplates.syntax.group.basics.rule4',
		]);
	}

	private renderVariables(): void {
		const sectionEl = this.createSection(
			t('settings.entryTemplates.syntax.help.variablesTitle'),
		);
		const listEl = sectionEl.createEl('ul', {
			cls: 'ioto-tasks-center__entry-template-rules',
		});
		for (const chip of getEntryTemplateVariableChips()) {
			const itemEl = listEl.createEl('li');
			itemEl.createEl('code', { text: chip.token });
			itemEl.createSpan({
				text: ` — ${t(
					`settings.entryTemplates.syntax.variable.${chip.name}` as TranslationKey,
				)}`,
			});
		}
		sectionEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t(
				'settings.entryTemplates.syntax.group.variables.promptHint',
			),
		});
		sectionEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t(
				'settings.entryTemplates.syntax.group.variables.deliverableHint',
			),
		});
	}

	private renderCommands(): void {
		const sectionEl = this.createSection(
			t('settings.entryTemplates.syntax.help.commandsTitle'),
		);
		this.createSyntaxTable(sectionEl, [
			{
				syntax: t('settings.entryTemplates.syntax.placeholder.command'),
				meaning: t(
					'settings.entryTemplates.syntax.commandPlaceholder.command',
				),
			},
			{
				syntax: t('settings.entryTemplates.syntax.placeholder.hotkey'),
				meaning: t(
					'settings.entryTemplates.syntax.commandPlaceholder.hotkey',
				),
			},
		]);
		sectionEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.commands.desc'),
		});
		sectionEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.commands.behavior'),
		});
	}

	private renderActions(): void {
		const sectionEl = this.createSection(
			t('settings.entryTemplates.syntax.help.actionsTitle'),
		);
		const kinds: readonly EntryTemplateCommandKind[] = [
			'input',
			'key',
			'wait',
		];
		const rows = kinds.map((kind) => ({
			syntax: t(
				`settings.entryTemplates.syntax.placeholder.${kind}` as TranslationKey,
			),
			meaning: t(
				`settings.entryTemplates.syntax.actionPlaceholder.${kind}` as TranslationKey,
			),
		}));
		this.createSyntaxTable(sectionEl, rows);
		sectionEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.actions.desc'),
		});
	}

	private renderKeys(): void {
		const sectionEl = this.createSection(
			t('settings.entryTemplates.syntax.help.keysTitle'),
		);
		this.createSyntaxTable(
			sectionEl,
			ENTRY_TEMPLATE_KEY_SPECS.map((spec) => ({
				syntax: getEntryTemplateKeyToken(spec),
				meaning: t(
					`settings.entryTemplates.syntax.key.${spec}` as TranslationKey,
				),
			})),
		);
	}

	private renderLimits(): void {
		const sectionEl = this.createSection(
			t('settings.entryTemplates.syntax.help.limitsTitle'),
		);
		this.createRuleList(sectionEl, [
			'settings.entryTemplates.syntax.group.notes.item1',
			'settings.entryTemplates.syntax.group.notes.item2',
			'settings.entryTemplates.syntax.group.notes.item3',
			'settings.entryTemplates.syntax.group.notes.item4',
			'settings.entryTemplates.syntax.group.notes.item5',
			'settings.entryTemplates.syntax.group.notes.item6',
		]);
	}
}
