/**
 * 创建任务弹窗「任务名称」按历史任务名自动补全的纯函数层（[[Plan-20261228-114017]] 阶段 1）。
 *
 * 候选严格限定「当前项目 + 与弹窗一致的任务类型」，零 DOM / 零 Obsidian 运行时依赖，
 * 可由 `node --test` + jiti 直接单测；`collectTaskNameSuggestions` 只做 vault 文件快照适配。
 */

import type { App } from 'obsidian';

import { PROJECT_METADATA_FILE_NAME } from './project-metadata';
import { isPathInsideRoot, normalizeVaultPath } from './task-path';
import { inferTaskType } from './task-type-infer';

export type TaskNameCompletionType = 'normal' | 'topic' | 'plan';

export interface TaskNameCompletionFile {
	path: string;
	basename: string;
	mtime: number;
}

export interface TaskNameCompletionItem {
	/** 反解出的当年输入名（即回填值）。 */
	label: string;
	count: number;
	mtime: number;
}

export interface TaskNameCompletionKeyState {
	open: boolean;
	hasItems: boolean;
}

export type TaskNameCompletionKeyAction = 'accept' | 'next' | 'prev' | 'close';

export const TASK_NAME_COMPLETION_LIMIT = 8;

const PLAN_MARKERS = ['计划', '計畫', 'Plan'];
const TOPIC_MARKERS = ['主题', '主題', 'Subject'];
/** `inferTaskType` 的 DATE_PATTERNS 未覆盖的遗留周格式（如 `IOTO Dashboard-2026-W-51`）。 */
const LEGACY_WEEK_NAME = /^\d{4}-W-\d{2}$/;

export function collectTaskNameSuggestions(
	app: App,
	tasksRootPath: string,
	type: TaskNameCompletionType,
	projectName: string,
): TaskNameCompletionItem[] {
	const files: TaskNameCompletionFile[] = app.vault
		.getMarkdownFiles()
		.map((file) => ({
			path: file.path,
			basename: file.basename,
			mtime: file.stat.mtime,
		}));
	return extractTaskNameCompletionItems(
		files,
		tasksRootPath,
		type,
		projectName,
	);
}

function stripProjectPrefix(basename: string, projectName: string): string {
	const prefix = `${projectName.trim()}-`;
	return prefix && basename.startsWith(prefix)
		? basename.slice(prefix.length)
		: basename;
}

/** 与 `buildTaskFileName` 严格互逆：由文件名反解创建时输入的自定义名称。 */
function resolveCompletionLabel(
	basename: string,
	type: TaskNameCompletionType,
	projectName: string,
): string | null {
	if (type === 'normal') {
		const name = stripProjectPrefix(basename, projectName);
		return LEGACY_WEEK_NAME.test(name) ? null : name;
	}

	const rest = stripProjectPrefix(basename, projectName);
	const markers = type === 'plan' ? PLAN_MARKERS : TOPIC_MARKERS;
	const head = rest.split('-')[0] ?? '';
	if (!markers.includes(head)) {
		return null;
	}
	const customName = rest.slice(head.length + 1);
	return customName.length > 0 ? customName : null;
}

function compareItems(a: TaskNameCompletionItem, b: TaskNameCompletionItem): number {
	if (a.count !== b.count) return b.count - a.count;
	if (a.mtime !== b.mtime) return b.mtime - a.mtime;
	return a.label.localeCompare(b.label);
}

export function extractTaskNameCompletionItems(
	files: readonly TaskNameCompletionFile[],
	tasksRootPath: string,
	type: TaskNameCompletionType,
	projectName: string,
): TaskNameCompletionItem[] {
	const trimmedProject = projectName.trim();
	if (!trimmedProject) {
		return [];
	}
	const normalizedRoot = normalizeVaultPath(tasksRootPath);
	const byKey = new Map<string, TaskNameCompletionItem>();

	for (const file of files) {
		const normalizedPath = normalizeVaultPath(file.path);
		if (!isPathInsideRoot(normalizedPath, normalizedRoot)) {
			continue;
		}
		const relative = normalizedPath.slice(normalizedRoot.length + 1);
		const fileProject = relative.split('/')[0] ?? '';
		if (fileProject !== trimmedProject) {
			continue;
		}
		if (`${file.basename}.md` === PROJECT_METADATA_FILE_NAME) {
			continue;
		}
		if (inferTaskType(file.basename, trimmedProject) !== type) {
			continue;
		}
		const label = resolveCompletionLabel(file.basename, type, trimmedProject);
		if (!label) {
			continue;
		}
		const key = label.toLowerCase();
		const existing = byKey.get(key);
		if (existing) {
			existing.count += 1;
			existing.mtime = Math.max(existing.mtime, file.mtime);
		} else {
			byKey.set(key, { label, count: 1, mtime: file.mtime });
		}
	}

	return [...byKey.values()].sort(compareItems);
}

export function getTaskNameCompletionItems(
	query: string,
	items: readonly TaskNameCompletionItem[],
): TaskNameCompletionItem[] {
	const normalizedQuery = query.trim().toLowerCase();
	const sorted = [...items].sort(compareItems);
	if (normalizedQuery.length === 0) {
		return sorted.slice(0, TASK_NAME_COMPLETION_LIMIT);
	}

	const prefixMatches: TaskNameCompletionItem[] = [];
	const substringMatches: TaskNameCompletionItem[] = [];
	for (const item of sorted) {
		const lowerLabel = item.label.toLowerCase();
		if (lowerLabel === normalizedQuery) {
			continue;
		}
		if (lowerLabel.startsWith(normalizedQuery)) {
			prefixMatches.push(item);
		} else if (lowerLabel.includes(normalizedQuery)) {
			substringMatches.push(item);
		}
	}
	return [...prefixMatches, ...substringMatches].slice(
		0,
		TASK_NAME_COMPLETION_LIMIT,
	);
}

export function resolveTaskNameCompletionKey(
	key: string,
	state: TaskNameCompletionKeyState,
): TaskNameCompletionKeyAction | null {
	if (!state.open) {
		return null;
	}
	if (key === 'Escape') {
		return 'close';
	}
	if (!state.hasItems) {
		return null;
	}
	switch (key) {
		case 'ArrowDown':
			return 'next';
		case 'ArrowUp':
			return 'prev';
		case 'Enter':
		case 'Tab':
			return 'accept';
		default:
			return null;
	}
}
