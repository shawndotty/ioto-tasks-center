/**
 * 非任务笔记 ↔ 任务文件的一对一绑定纯函数层（[[Plan-20261217-213823]] §4.1）。
 *
 * 绑定值格式：frontmatter 属性 `ioto-linked-task: "[[任务笔记名]]"`。
 * 选区规范化复用 `selected-text-subtask` 的既有口径，不重复实现。
 */

import { normalizeSelectedSubtaskDisplayText } from './selected-text-subtask';

/** 绑定属性名：跨插件语义型属性统一 kebab + `ioto-` 前缀。 */
export const LINKED_TASK_PROPERTY = 'ioto-linked-task';

/** wikilink 字符串（可带 alias / subpath），两侧空白忽略。 */
const WIKILINK_PATTERN = /^\[\[([^\]]+)\]\]$/;

/**
 * 把任务笔记名转成可写入 frontmatter 的 wikilink 文本。
 * 去空白、去首尾 `[[ ]]`；空则返回 `null`。
 */
export function buildLinkedTaskPropertyValue(linktext: string): string | null {
	const trimmed = linktext.trim();
	const stripped = trimmed
		.replace(/^\[\[/, '')
		.replace(/\]\]$/, '')
		.trim();
	if (stripped.length === 0) {
		return null;
	}
	return `[[${stripped}]]`;
}

/**
 * 解析绑定属性原始值：只接受字符串，且必须是 `[[...]]` 形态的 wikilink。
 * 剥离 `|alias` 与 `#subpath`；非 wikilink 或空返回 `null`。
 */
export function parseLinkedTaskPropertyValue(raw: unknown): string | null {
	if (typeof raw !== 'string') {
		return null;
	}
	const match = raw.trim().match(WIKILINK_PATTERN);
	if (!match) {
		return null;
	}
	let inner = match[1] ?? '';
	const pipeIndex = inner.indexOf('|');
	if (pipeIndex >= 0) {
		inner = inner.slice(0, pipeIndex);
	}
	const hashIndex = inner.indexOf('#');
	if (hashIndex >= 0) {
		inner = inner.slice(0, hashIndex);
	}
	const linkpath = inner.trim();
	return linkpath.length > 0 ? linkpath : null;
}

/** 选区规范化（换行折叠为空格、压缩空白、去首尾空白）。 */
export function normalizeLinkedTaskSelection(selection: string): string {
	return normalizeSelectedSubtaskDisplayText(selection);
}

/** 选区是否为空（空串 / 纯空白视为无选区）。 */
export function isLinkedTaskSelectionEmpty(selection: string): boolean {
	return normalizeLinkedTaskSelection(selection).length === 0;
}
