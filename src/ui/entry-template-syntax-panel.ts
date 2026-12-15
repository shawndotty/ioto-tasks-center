/**
 * 条目模板编辑弹窗的折叠速查面板与实时校验/动作链预览
 * （[[Plan-20261215-142819]] 阶段 2）。
 *
 * 纯 DOM 渲染：分组内容与芯片数据来自 `entry-template-syntax-meta.ts`，
 * 校验与预览来自 `task-entry-template-action-preview.ts`；插入统一走
 * `insertTextareaRange`（`execCommand('insertText')`，一步撤销）。
 */

import { Platform } from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import {
	ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS,
	ENTRY_TEMPLATE_KEY_SPECS,
	ENTRY_TEMPLATE_WAIT_PRESETS_MS,
	ENTRY_TEMPLATE_WAIT_STEP_MAX_MS,
	getEntryTemplateKeyToken,
	getEntryTemplateKeywordSkeleton,
	getEntryTemplateVariableChips,
	getEntryTemplateWaitToken,
} from '../tasks-center/entry-template-syntax-meta';
import {
	buildEntryTemplateActionPreview,
	type EntryTemplateActionPreviewIssue,
	type EntryTemplateActionPreviewStep,
} from '../tasks-center/task-entry-template-action-preview';
import type { EntryTemplateCommandKind } from '../tasks-center/task-entry-template-command';
import { insertTextareaRange } from './list-edit-textarea';

export interface EntryTemplateSyntaxPanelOptions {
	containerEl: HTMLElement;
	textArea: HTMLTextAreaElement;
	onOpenHelp: () => void;
}

const ACTION_ROW_KINDS: readonly EntryTemplateCommandKind[] = [
	'input',
	'key',
	'wait',
];

export class EntryTemplateSyntaxPanel {
	private readonly textArea: HTMLTextAreaElement;
	private readonly previewBodyEl: HTMLElement;

	constructor(options: EntryTemplateSyntaxPanelOptions) {
		this.textArea = options.textArea;
		const rootEl = options.containerEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-syntax',
		});
		this.previewBodyEl = this.renderPreview(rootEl);
		this.renderQuickReference(rootEl, options.onOpenHelp);
	}

	refreshPreview(content: string): void {
		const preview = buildEntryTemplateActionPreview(content, {
			isMac: Platform.isMacOS === true,
		});
		this.previewBodyEl.empty();
		if (preview.steps.length === 0) {
			this.previewBodyEl.createDiv({
				cls: 'ioto-tasks-center__entry-template-preview-empty',
				text: t('settings.entryTemplates.syntax.preview.empty'),
			});
			return;
		}
		const listEl = this.previewBodyEl.createEl('ol', {
			cls: 'ioto-tasks-center__entry-template-preview-steps',
		});
		for (const step of preview.steps) {
			listEl.createEl('li', { text: formatPreviewStep(step) });
		}
		if (preview.issues.length === 0) {
			return;
		}
		const issuesEl = this.previewBodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-preview-issues',
		});
		issuesEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-preview-issues-title',
			text: t('settings.entryTemplates.syntax.preview.issuesTitle'),
		});
		const issueListEl = issuesEl.createEl('ul');
		for (const issue of preview.issues) {
			issueListEl.createEl('li', { text: formatPreviewIssue(issue) });
		}
	}

	private renderPreview(rootEl: HTMLElement): HTMLElement {
		const previewEl = rootEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-preview',
		});
		previewEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-preview-title',
			text: t('settings.entryTemplates.syntax.preview.title'),
		});
		const bodyEl = previewEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-preview-body',
		});
		bodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-preview-empty',
			text: t('settings.entryTemplates.syntax.preview.empty'),
		});
		return bodyEl;
	}

	private renderQuickReference(
		rootEl: HTMLElement,
		onOpenHelp: () => void,
	): void {
		const quickRefEl = rootEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-quickref',
		});
		const headerEl = quickRefEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-quickref-header',
		});
		headerEl.createSpan({
			cls: 'ioto-tasks-center__entry-template-quickref-title',
			text: t('settings.entryTemplates.syntax.quickRefTitle'),
		});
		const examplesEl = headerEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-examples',
		});
		examplesEl.createSpan({
			cls: 'ioto-tasks-center__entry-template-examples-label',
			text: t('settings.entryTemplates.syntax.examplesLabel'),
		});
		this.createChipButton(
			examplesEl,
			t('settings.entryTemplates.syntax.example.inputEnter'),
			() => {
				this.appendExample(
					t(
						'settings.entryTemplates.syntax.example.inputEnterText',
					),
				);
			},
			'ioto-tasks-center__entry-template-example-button',
		);
		this.createChipButton(
			examplesEl,
			t('settings.entryTemplates.syntax.example.commandWaitEnter'),
			() => {
				this.appendExample(
					t(
						'settings.entryTemplates.syntax.example.commandWaitEnterText',
					),
				);
			},
			'ioto-tasks-center__entry-template-example-button',
		);

		this.renderBasicsGroup(quickRefEl);
		this.renderVariablesGroup(quickRefEl);
		this.renderCommandsGroup(quickRefEl);
		this.renderActionsGroup(quickRefEl);
		this.renderNotesGroup(quickRefEl);

		const helpButtonEl = quickRefEl.createEl('button', {
			cls: 'ioto-tasks-center__entry-template-help-button',
			text: t('settings.entryTemplates.syntax.openHelp'),
		});
		helpButtonEl.type = 'button';
		helpButtonEl.addEventListener('click', () => {
			onOpenHelp();
		});
	}

	private createGroup(
		parentEl: HTMLElement,
		title: string,
	): HTMLElement {
		const detailsEl = parentEl.createEl('details', {
			cls: 'ioto-tasks-center__entry-template-group',
		});
		detailsEl.createEl('summary', {
			cls: 'ioto-tasks-center__entry-template-group-title',
			text: title,
		});
		return detailsEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-group-body',
		});
	}

	private renderBasicsGroup(parentEl: HTMLElement): void {
		const bodyEl = this.createGroup(
			parentEl,
			t('settings.entryTemplates.syntax.group.basics.title'),
		);
		const listEl = bodyEl.createEl('ul', {
			cls: 'ioto-tasks-center__entry-template-rules',
		});
		for (const key of [
			'settings.entryTemplates.syntax.group.basics.rule1',
			'settings.entryTemplates.syntax.group.basics.rule2',
			'settings.entryTemplates.syntax.group.basics.rule3',
			'settings.entryTemplates.syntax.group.basics.rule4',
		] as const) {
			listEl.createEl('li', { text: t(key) });
		}
	}

	private renderVariablesGroup(parentEl: HTMLElement): void {
		const bodyEl = this.createGroup(
			parentEl,
			t('settings.entryTemplates.syntax.group.variables.title'),
		);
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t(
				'settings.entryTemplates.syntax.group.variables.builtinLabel',
			),
		});
		const chipsEl = bodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-chips',
		});
		for (const chip of getEntryTemplateVariableChips()) {
			const buttonEl = this.createChipButton(
				chipsEl,
				chip.token,
				() => {
					this.insertToken(chip.token);
				},
			);
			buttonEl.title = t(
				`settings.entryTemplates.syntax.variable.${chip.name}` as TranslationKey,
			);
		}
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t(
				'settings.entryTemplates.syntax.group.variables.promptHint',
			),
		});
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t(
				'settings.entryTemplates.syntax.group.variables.deliverableHint',
			),
		});
	}

	private renderCommandsGroup(parentEl: HTMLElement): void {
		const bodyEl = this.createGroup(
			parentEl,
			t('settings.entryTemplates.syntax.group.commands.title'),
		);
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.commands.desc'),
		});
		const rowsEl = bodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-rows',
		});
		this.renderPlaceholderRow(
			rowsEl,
			'command',
			t('settings.entryTemplates.syntax.placeholder.command'),
			t(
				'settings.entryTemplates.syntax.commandPlaceholder.command',
			),
		);
		this.renderPlaceholderRow(
			rowsEl,
			'hotkey',
			t('settings.entryTemplates.syntax.placeholder.hotkey'),
			t(
				'settings.entryTemplates.syntax.commandPlaceholder.hotkey',
			),
		);
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.commands.behavior'),
		});
	}

	private renderActionsGroup(parentEl: HTMLElement): void {
		const bodyEl = this.createGroup(
			parentEl,
			t('settings.entryTemplates.syntax.group.actions.title'),
		);
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.actions.desc'),
		});
		const rowsEl = bodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-rows',
		});
		const descriptions: Record<EntryTemplateCommandKind, TranslationKey> = {
			command: 'settings.entryTemplates.syntax.commandPlaceholder.command',
			hotkey: 'settings.entryTemplates.syntax.commandPlaceholder.hotkey',
			input: 'settings.entryTemplates.syntax.actionPlaceholder.input',
			key: 'settings.entryTemplates.syntax.actionPlaceholder.key',
			wait: 'settings.entryTemplates.syntax.actionPlaceholder.wait',
		};
		for (const kind of ACTION_ROW_KINDS) {
			this.renderPlaceholderRow(
				rowsEl,
				kind,
				t(
					`settings.entryTemplates.syntax.placeholder.${kind}` as TranslationKey,
				),
				t(descriptions[kind]),
			);
		}

		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t('settings.entryTemplates.syntax.group.actions.keysLabel'),
		});
		const keyChipsEl = bodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-chips',
		});
		for (const spec of ENTRY_TEMPLATE_KEY_SPECS) {
			const buttonEl = this.createChipButton(
				keyChipsEl,
				getEntryTemplateKeyToken(spec),
				() => {
					this.insertToken(getEntryTemplateKeyToken(spec));
				},
			);
			buttonEl.title = t(
				`settings.entryTemplates.syntax.key.${spec}` as TranslationKey,
			);
		}
		bodyEl.createEl('p', {
			cls: 'ioto-tasks-center__entry-template-hint',
			text: t(
				'settings.entryTemplates.syntax.group.actions.waitPresetsLabel',
			),
		});
		const waitChipsEl = bodyEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-chips',
		});
		for (const ms of ENTRY_TEMPLATE_WAIT_PRESETS_MS) {
			this.createChipButton(
				waitChipsEl,
				getEntryTemplateWaitToken(ms),
				() => {
					this.insertToken(getEntryTemplateWaitToken(ms));
				},
			);
		}
	}

	private renderNotesGroup(parentEl: HTMLElement): void {
		const bodyEl = this.createGroup(
			parentEl,
			t('settings.entryTemplates.syntax.group.notes.title'),
		);
		const listEl = bodyEl.createEl('ul', {
			cls: 'ioto-tasks-center__entry-template-rules',
		});
		const keys = [
			'settings.entryTemplates.syntax.group.notes.item1',
			'settings.entryTemplates.syntax.group.notes.item2',
			'settings.entryTemplates.syntax.group.notes.item3',
			'settings.entryTemplates.syntax.group.notes.item4',
			'settings.entryTemplates.syntax.group.notes.item5',
			'settings.entryTemplates.syntax.group.notes.item6',
		] as const;
		for (const key of keys) {
			listEl.createEl('li', { text: t(key) });
		}
	}

	private renderPlaceholderRow(
		parentEl: HTMLElement,
		kind: EntryTemplateCommandKind,
		label: string,
		description: string,
	): void {
		const rowEl = parentEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-row',
		});
		this.createChipButton(rowEl, label, () => {
			this.insertToken(getEntryTemplateKeywordSkeleton(kind), 2);
		});
		rowEl.createSpan({
			cls: 'ioto-tasks-center__entry-template-row-desc',
			text: description,
		});
	}

	private createChipButton(
		parentEl: HTMLElement,
		label: string,
		onClick: () => void,
		cls = 'ioto-tasks-center__entry-template-chip',
	): HTMLButtonElement {
		const buttonEl = parentEl.createEl('button', {
			cls,
			text: label,
		});
		buttonEl.type = 'button';
		buttonEl.addEventListener('click', () => {
			onClick();
		});
		return buttonEl;
	}

	private insertToken(token: string, cursorBack = 0): void {
		const start = this.textArea.selectionStart;
		const end = this.textArea.selectionEnd;
		const cursor = start + token.length - cursorBack;
		insertTextareaRange(this.textArea, start, end, token, cursor);
	}

	private appendExample(exampleText: string): void {
		const value = this.textArea.value;
		const prefix =
			value.length > 0 && !value.endsWith('\n') ? '\n' : '';
		const insertion = prefix + exampleText;
		const start = value.length;
		insertTextareaRange(
			this.textArea,
			start,
			start,
			insertion,
			start + insertion.length,
		);
	}
}

function formatPreviewStep(step: EntryTemplateActionPreviewStep): string {
	switch (step.kind) {
		case 'command':
			return t('settings.entryTemplates.syntax.preview.step.command', [
				step.value,
			]);
		case 'hotkey':
			return t('settings.entryTemplates.syntax.preview.step.hotkey', [
				step.value,
			]);
		case 'input':
			return t('settings.entryTemplates.syntax.preview.step.input', [
				step.value,
			]);
		case 'key':
			return t('settings.entryTemplates.syntax.preview.step.key', [
				step.value,
			]);
		case 'wait':
			return t('settings.entryTemplates.syntax.preview.step.wait', [
				step.value,
			]);
	}
}

function formatPreviewIssue(issue: EntryTemplateActionPreviewIssue): string {
	switch (issue.reason) {
		case 'empty':
			return t('settings.entryTemplates.syntax.issue.empty', [
				issue.raw,
			]);
		case 'invalidKey':
			return t('settings.entryTemplates.syntax.issue.invalidKey', [
				issue.raw,
				ENTRY_TEMPLATE_KEY_SPECS.join(' / '),
			]);
		case 'invalidWait':
			return t('settings.entryTemplates.syntax.issue.invalidWait', [
				issue.raw,
				String(ENTRY_TEMPLATE_WAIT_STEP_MAX_MS),
			]);
		case 'invalidHotkey':
			return t('settings.entryTemplates.syntax.issue.invalidHotkey', [
				issue.raw,
			]);
		case 'waitBudgetExceeded':
			return t(
				'settings.entryTemplates.syntax.issue.waitBudgetExceeded',
				[issue.raw, String(ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS)],
			);
	}
}
