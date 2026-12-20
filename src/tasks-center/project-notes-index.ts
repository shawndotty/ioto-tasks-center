/**
 * 项目笔记浏览窗口的纯逻辑（[[Plan-20261220-074922]] §4.2）。
 *
 * 🔴 零 DOM、零 App、零 obsidian 运行时依赖：只 `import type`，
 *    可在 `node --test` + jiti 下单测。
 */

import type { ProjectNoteCategory, TaskFileEntry, TaskLinkEntry } from './types';
import { isPathInsideRoot, normalizeVaultPath } from './task-path';

export const PROJECT_NOTE_CATEGORIES: readonly ProjectNoteCategory[] = [
	'input',
	'output',
	'outcome',
	'task',
];

/** 读取 `Project` 属性原值并归一化为非空字符串数组。 */
export function readProjectValues(raw: unknown): string[] {
	if (Array.isArray(raw)) {
		return raw.flatMap((item) => readProjectValues(item));
	}
	if (typeof raw === 'string') {
		const value = raw.trim();
		return value.length > 0 ? [value] : [];
	}
	if (typeof raw === 'number' && Number.isFinite(raw)) {
		return [String(raw)];
	}
	return [];
}

/** 多值 `Project` 任一成员 trim 后精确命中当前项目名。 */
export function matchesProject(raw: unknown, projectName: string): boolean {
	const target = projectName.trim();
	return target.length > 0 && readProjectValues(raw).includes(target);
}

/** 路径任一段以 `.` 开头即隐藏（`.trash` 等不得进入结果）。 */
export function isHiddenVaultPath(path: string): boolean {
	return normalizeVaultPath(path)
		.split('/')
		.some((segment) => segment.startsWith('.'));
}

/** 成果文件夹匹配：exact 优先，否则 `-项目名` 后缀；无命中返回 []。 */
export function resolveOutcomeFolderNames(
	folderNames: readonly string[],
	projectName: string,
): string[] {
	const target = projectName.trim();
	if (target.length === 0) {
		return [];
	}

	const names = folderNames.filter((name) => name.trim().length > 0);
	const exact = names.filter((name) => name === target);
	if (exact.length > 0) {
		return [...new Set(exact)];
	}

	const suffix = names.filter(
		(name) => name.endsWith(`-${target}`) && name.length > target.length + 1,
	);
	return [...new Set(suffix)];
}

/** 最小文件描述：snapshot 层从 TFile / frontmatter 取值后传入，便于纯函数测试。 */
export interface ProjectNoteFileDescriptor {
	path: string;
	/** md: basename；非 md: name（含扩展名）。 */
	title: string;
	/** 仅输入 / 输出使用（frontmatter.Project 原值）。 */
	projectRaw?: unknown;
	/** 首个有效别名（仅 md 笔记）。 */
	alias?: string;
	/** 文件修改时间（`TFile.stat.mtime`，毫秒）；缺省不写条目键。 */
	mtime?: number;
	/** 文件创建时间（`TFile.stat.ctime`，毫秒）；缺省不写条目键。 */
	ctime?: number;
}

function stripMdExtension(path: string): string {
	return path.replace(/\.md$/i, '');
}

function toNoteEntry(file: ProjectNoteFileDescriptor): TaskLinkEntry {
	return {
		path: file.path,
		title: file.title,
		subPath: stripMdExtension(file.path),
		kind: 'note',
		...(file.alias ? { alias: file.alias } : {}),
		...(typeof file.mtime === 'number' ? { mtime: file.mtime } : {}),
		...(typeof file.ctime === 'number' ? { ctime: file.ctime } : {}),
	};
}

/** 路径按码元顺序比较：比 `localeCompare` 轻量，跨平台结果稳定。 */
function comparePaths(left: string, right: string): number {
	if (left === right) {
		return 0;
	}
	return left < right ? -1 : 1;
}

/** 输入 / 输出：根目录之下、非隐藏、`Project` 命中当前项目的条目。 */
export function collectProjectMetadataEntries(
	files: readonly ProjectNoteFileDescriptor[],
	options: { rootPath: string; projectName: string },
): TaskLinkEntry[] {
	const seen = new Set<string>();
	const entries: TaskLinkEntry[] = [];
	for (const file of files) {
		if (seen.has(file.path)) {
			continue;
		}
		if (!isPathInsideRoot(file.path, options.rootPath)) {
			continue;
		}
		if (isHiddenVaultPath(file.path)) {
			continue;
		}
		if (!matchesProject(file.projectRaw, options.projectName)) {
			continue;
		}
		seen.add(file.path);
		entries.push(toNoteEntry(file));
	}
	return entries.sort((left, right) => comparePaths(left.path, right.path));
}

/** 成果：匹配到的项目成果文件夹内递归全部文件（含非 md 附件）。 */
export function collectProjectOutcomeEntries(
	files: readonly ProjectNoteFileDescriptor[],
	options: {
		outcomeRootPath: string;
		projectName: string;
		folderNames: readonly string[];
	},
): TaskLinkEntry[] {
	const matchedNames = resolveOutcomeFolderNames(
		options.folderNames,
		options.projectName,
	);
	if (matchedNames.length === 0) {
		return [];
	}

	const rootPath = normalizeVaultPath(options.outcomeRootPath);
	const folderPaths = matchedNames.map((name) => `${rootPath}/${name}`);
	const seen = new Set<string>();
	const entries: TaskLinkEntry[] = [];
	for (const file of files) {
		if (seen.has(file.path)) {
			continue;
		}
		if (isHiddenVaultPath(file.path)) {
			continue;
		}
		if (
			!folderPaths.some((folderPath) =>
				isPathInsideRoot(file.path, folderPath),
			)
		) {
			continue;
		}
		seen.add(file.path);
		entries.push(toNoteEntry(file));
	}
	return entries.sort((left, right) => comparePaths(left.path, right.path));
}

/** 任务条目转换：排序由调用方先 `sortTasksForPresentation` 再传入。 */
export function buildProjectTaskEntries(
	tasks: readonly (TaskFileEntry | Pick<TaskFileEntry, 'path' | 'basename'> &
		Partial<Pick<TaskFileEntry, 'mtime' | 'ctime'>>)[],
	aliasByPath?: ReadonlyMap<string, string>,
): TaskLinkEntry[] {
	return tasks.map((task) => {
		const alias = aliasByPath?.get(task.path);
		return {
			path: task.path,
			title: task.basename,
			subPath: stripMdExtension(task.path),
			kind: 'task',
			...(alias ? { alias } : {}),
			...(typeof task.mtime === 'number' ? { mtime: task.mtime } : {}),
			...(typeof task.ctime === 'number' ? { ctime: task.ctime } : {}),
		};
	});
}
