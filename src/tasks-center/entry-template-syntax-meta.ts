/**
 * 条目模板语法元数据的单一来源（[[Plan-20261215-142819]] §二.1）。
 *
 * 速查面板、自动补全与实时校验共用同一份关键字、按键白名单、内置变量与等待预设；
 * 关键字 / 按键 / 等待上限直接复用解析器模块的导出口径，避免多份副本漂移。
 * 人类可读描述只放 locale key，不在本模块硬编码文案。
 */

import {
	ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS,
	ENTRY_TEMPLATE_COMMAND_KEYWORDS,
	ENTRY_TEMPLATE_KEY_SPECS,
	ENTRY_TEMPLATE_WAIT_STEP_MAX_MS,
	type EntryTemplateCommandKind,
} from './task-entry-template-command';
import {
	ENTRY_TEMPLATE_BUILTIN_VARIABLES,
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
} from './task-entry-template';

export const ENTRY_TEMPLATE_WAIT_PRESETS_MS = [300, 500, 800, 1000] as const;

export {
	ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS,
	ENTRY_TEMPLATE_BUILTIN_VARIABLES,
	ENTRY_TEMPLATE_COMMAND_KEYWORDS,
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	ENTRY_TEMPLATE_KEY_SPECS,
	ENTRY_TEMPLATE_WAIT_STEP_MAX_MS,
};

export type EntryTemplateSyntaxKeyword = EntryTemplateCommandKind;

export interface EntryTemplateKeywordSkeleton {
	kind: EntryTemplateSyntaxKeyword;
	keyword: string;
	skeleton: string;
	cursorBack: number;
}

export interface EntryTemplateVariableChip {
	name: string;
	token: string;
	builtin: boolean;
}

/** 关键字占位符骨架（`{{command:}}` 等），点击插入后光标落在 `}}` 之前。 */
export function getEntryTemplateKeywordSkeleton(
	kind: EntryTemplateCommandKind,
): string {
	return `{{${kind}:}}`;
}

export function getEntryTemplateKeywordSkeletons(): EntryTemplateKeywordSkeleton[] {
	return ENTRY_TEMPLATE_COMMAND_KEYWORDS.map((kind) => ({
		kind,
		keyword: kind,
		skeleton: getEntryTemplateKeywordSkeleton(kind),
		cursorBack: 2,
	}));
}

/** 速查面板内置变量芯片：内置变量 + 交付物变量，按展示顺序去重。 */
export function getEntryTemplateVariableChips(): EntryTemplateVariableChip[] {
	const names: string[] = [...ENTRY_TEMPLATE_BUILTIN_VARIABLES];
	if (!names.includes(ENTRY_TEMPLATE_DELIVERABLE_VARIABLE)) {
		names.push(ENTRY_TEMPLATE_DELIVERABLE_VARIABLE);
	}
	return names.map((name) => ({
		name,
		token: `{{${name}}}`,
		builtin: ENTRY_TEMPLATE_BUILTIN_VARIABLES.includes(name),
	}));
}

/** `{{key:...}}` 完整占位符写法（按键芯片点击即插入）。 */
export function getEntryTemplateKeyToken(spec: string): string {
	return `{{key:${spec}}}`;
}

/** `{{wait:...}}` 完整占位符写法（常用等待值芯片点击即插入）。 */
export function getEntryTemplateWaitToken(ms: number): string {
	return `{{wait:${ms}}}`;
}
