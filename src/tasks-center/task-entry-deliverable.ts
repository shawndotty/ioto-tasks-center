/**
 * 「基于交付物使用条目模板」的纯函数层（[[Plan-20261215-055616]] §三 阶段 1）。
 *
 * 零 DOM / 零 Obsidian app 运行期依赖；只复用任务行解析与条目模板变量抽取。
 */

import { splitTaskLine } from './note-structure';
import {
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	extractEntryTemplateVariables,
} from './task-entry-template';

/** 与 `task-polish-prompt.ts` 的 `DELIVERABLE_TOKEN_PATTERN` 同口径（保留别名 / 锚点）。 */
const DELIVERABLE_TOKEN_PATTERN = /@\[\[[^\]\r\n]+\]\]/g;

/**
 * 只取任务行 body 里的 `@[[…]]` 原始 token（含前导 `@`）。
 * 续行、普通 `[[…]]` 与控制项里的链接都不算；按去 `@` 后的链接串去重，保留首次出现顺序。
 */
export function extractTaskDeliverables(rawLine: string): string[] {
	const body = splitTaskLine(rawLine)?.body;
	if (!body) {
		return [];
	}
	const matches = body.match(DELIVERABLE_TOKEN_PATTERN);
	if (!matches) {
		return [];
	}

	const seen = new Set<string>();
	const tokens: string[] = [];
	for (const token of matches) {
		const key = toDeliverableLinkValue(token);
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		tokens.push(token);
	}
	return tokens;
}

/** `@[[A]]` → `[[A]]`：只去掉前导 `@`，别名 / 锚点原样保留。 */
export function toDeliverableLinkValue(token: string): string {
	return token.startsWith('@') ? token.slice(1) : token;
}

/** 模板正文是否显式使用 `{{deliverable}}`（`\{{deliverable}}` 转义不算）。 */
export function templateUsesDeliverable(content: string): boolean {
	return extractEntryTemplateVariables(content).some(
		(variable) => variable.name === ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	);
}
