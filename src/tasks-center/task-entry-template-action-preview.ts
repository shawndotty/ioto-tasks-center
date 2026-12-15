/**
 * 条目模板实时校验与动作链预览纯函数（[[Plan-20261215-142819]] §二.3）。
 *
 * 直接复用 `parseEntryTemplateCommands()` 与按键 / 等待 / 快捷键校验函数，
 * 校验口径与派发层保持一致；只做展示，不阻塞保存，也不判定命令是否已注册
 * 或快捷键是否已有本机绑定（运行时信息，由应用时的 Notice 兜底）。
 */

import {
	ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS,
	normalizeHotkeySpec,
	parseEntryTemplateCommands,
	parseEntryTemplateKeySpec,
	parseEntryTemplateWaitMs,
	type EntryTemplateCommandKind,
} from './task-entry-template-command';

export type EntryTemplateActionPreviewIssueReason =
	| 'empty'
	| 'invalidKey'
	| 'invalidWait'
	| 'invalidHotkey'
	| 'waitBudgetExceeded';

export interface EntryTemplateActionPreviewStep {
	raw: string;
	kind: EntryTemplateCommandKind;
	value: string;
}

export interface EntryTemplateActionPreviewIssue {
	raw: string;
	reason: EntryTemplateActionPreviewIssueReason;
}

export interface EntryTemplateActionPreview {
	steps: EntryTemplateActionPreviewStep[];
	issues: EntryTemplateActionPreviewIssue[];
}

export interface EntryTemplateActionPreviewOptions {
	isMac: boolean;
}

export function buildEntryTemplateActionPreview(
	content: string,
	options: EntryTemplateActionPreviewOptions,
): EntryTemplateActionPreview {
	const { commands } = parseEntryTemplateCommands(content);
	const steps: EntryTemplateActionPreviewStep[] = commands.map((token) => ({
		raw: token.raw,
		kind: token.kind,
		value: token.value,
	}));
	const issues: EntryTemplateActionPreviewIssue[] = [];
	let waitedMs = 0;

	for (const token of commands) {
		const value = token.value.trim();
		switch (token.kind) {
			case 'input':
			case 'command': {
				if (value.length === 0) {
					issues.push({ raw: token.raw, reason: 'empty' });
				}
				break;
			}
			case 'hotkey': {
				if (normalizeHotkeySpec(value, options.isMac) === null) {
					issues.push({ raw: token.raw, reason: 'invalidHotkey' });
				}
				break;
			}
			case 'key': {
				if (parseEntryTemplateKeySpec(value) === null) {
					issues.push({ raw: token.raw, reason: 'invalidKey' });
				}
				break;
			}
			case 'wait': {
				const ms = parseEntryTemplateWaitMs(value);
				if (ms === null) {
					issues.push({ raw: token.raw, reason: 'invalidWait' });
					break;
				}
				if (
					waitedMs + ms >
					ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS
				) {
					issues.push({
						raw: token.raw,
						reason: 'waitBudgetExceeded',
					});
				}
				waitedMs += ms;
				break;
			}
		}
	}

	return { steps, issues };
}
