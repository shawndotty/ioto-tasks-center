/**
 * 外部入口「基于选中内容使用条目模板」的纯编排层（[[Plan-20261217-213823]] §4.3）。
 *
 * 候选筛选口径：配置启用 + 目标任务项目可用 + 至少 1 个提示变量
 * （0 个提示变量的模板不列为候选，无法承载选中文本）。
 * 变量注入：恰好 1 个提示变量时自动用选中文本覆盖（含原默认值），>1 个走弹窗。
 *
 * 零 DOM / 零 obsidian 运算时依赖（仅经 task-entry-template 间接引类型），可 jiti 直导。
 */

import { isTemplateAvailableForProject } from './batch-task-template';
import {
	extractEntryTemplateVariables,
	type EntryTemplateConfig,
	type EntryTemplateVariable,
	type TaskEntryTemplate,
} from './task-entry-template';
import {
	parseEntryTemplateCommands,
	type EntryTemplateCommandToken,
} from './task-entry-template-command';

export interface LinkedEntryTemplateCandidate {
	template: TaskEntryTemplate;
	/** 已剥离动作占位符的模板正文（供渲染）。 */
	cleanedContent: string;
	/** 被剥离的动作占位符（条目写入后由外部入口派发）。 */
	commands: EntryTemplateCommandToken[];
	/** 提示变量（≥1）。 */
	variables: EntryTemplateVariable[];
}

export type LinkedTemplateValueResolution =
	| { mode: 'auto'; values: Record<string, string> }
	| { mode: 'modal'; variables: EntryTemplateVariable[] };

/** 收集可用于「外部入口使用条目模板」的候选模板。 */
export function collectLinkedEntryTemplates(
	config: EntryTemplateConfig,
	targetProject: string,
): LinkedEntryTemplateCandidate[] {
	if (!config.enabled) {
		return [];
	}

	const candidates: LinkedEntryTemplateCandidate[] = [];
	for (const template of config.templates) {
		if (!isTemplateAvailableForProject(template, targetProject)) {
			continue;
		}
		const { cleanedContent, commands } = parseEntryTemplateCommands(
			template.content,
		);
		const variables = extractEntryTemplateVariables(cleanedContent);
		if (variables.length < 1) {
			continue;
		}
		candidates.push({
			template,
			cleanedContent,
			commands,
			variables,
		});
	}
	return candidates;
}

/**
 * 决定候选模板的变量注入方式：
 * 恰好 1 个提示变量 → 自动用规范化后的选中文本覆盖；
 * >1 个 → 交给变量弹窗收集（不预填）。
 */
export function resolveLinkedTemplateValues(
	candidate: LinkedEntryTemplateCandidate,
	normalizedSelection: string,
): LinkedTemplateValueResolution {
	if (candidate.variables.length === 1) {
		const variable = candidate.variables[0];
		return {
			mode: 'auto',
			values: variable ? { [variable.name]: normalizedSelection } : {},
		};
	}
	return { mode: 'modal', variables: candidate.variables };
}
