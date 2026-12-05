/**
 * 删除条目时「同时删除笔记」的候选抽取（纯计算，零 obsidian 依赖）。
 *
 * 口径与 `deleteSelected` 的删除范围严格一致：只取任务行 + 其下连续续行，
 * 不扫 frontmatter、不扫其它条目、不扫嵌套子任务行。
 *
 * 解析走「注入 resolver」而非直接 import obsidian，便于 jiti 单测；生产由
 * `task-view-selection.ts` 传入 `parseLinktext` + `getFirstLinkpathDest` 包装。
 */

import { splitDisplayText } from './note-controls';

/** 解析到的一篇候选笔记。 */
export interface EntryLinkedFile {
	path: string;
	basename: string;
	/** 原始 linktext，保留供调试（可能含 `|别名` / `#锚点` / `^块id`）。 */
	linktext: string;
}

/** 注入解析器：返回 null 表示幽灵链接（解析不到文件）。 */
export type EntryLinkResolver = (
	linktext: string,
) => { path: string; basename: string } | null;

/** 与 `collectLinks` 同口径，额外兼容 `![[…]]` 嵌入。 */
const WIKILINK_RE = /!?@?\[\[([^\]]+)\]\]/g;

/**
 * 从任务行 + 续行抽 linktext。
 *
 * 先用 `splitDisplayText` 剥掉控制片段（`depends：[[…]]`、`#ioto/depends/N`
 * 等）——它们是执行元数据，不是交付物，删了会误伤别的条目。
 * 别名 / subpath 不在这一层清理，留给 resolver 按核心口径处理。
 */
export function collectEntryLinktexts(lines: readonly string[]): string[] {
	const linktexts: string[] = [];
	const seen = new Set<string>();
	for (const line of lines) {
		const { text } = splitDisplayText(line);
		for (const match of text.matchAll(WIKILINK_RE)) {
			const target = (match[1] ?? '')
				.trim()
				.replace(/^[!@]+/, '')
				.trim();
			if (!target || seen.has(target)) {
				continue;
			}
			seen.add(target);
			linktexts.push(target);
		}
	}
	return linktexts;
}

/**
 * 把 linktext 解析成候选文件：过滤幽灵链接、排除当前 `view.file`、按 path 去重。
 */
export function resolveEntryLinkedFiles(
	linktexts: readonly string[],
	resolve: EntryLinkResolver,
	excludePath?: string | null,
): EntryLinkedFile[] {
	const files: EntryLinkedFile[] = [];
	const seen = new Set<string>();
	for (const linktext of linktexts) {
		const target = resolve(linktext);
		if (!target || !target.path) {
			continue;
		}
		if (excludePath && target.path === excludePath) {
			continue;
		}
		if (seen.has(target.path)) {
			continue;
		}
		seen.add(target.path);
		files.push({ path: target.path, basename: target.basename, linktext });
	}
	return files;
}
