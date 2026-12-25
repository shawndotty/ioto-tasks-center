/**
 * 「时段轨迹」取数：并发扫项目任务文件 → 汇总 `resolvedLinks` → 纯模型快照。
 *
 * 不读任务正文（`includeContent: false`），关联笔记只读 `stat` 与别名 frontmatter。
 */

import { TFile, type App } from 'obsidian';

import { mapWithConcurrency } from '../../tasks-center/async';
import { listProjectFolders, listProjectTaskFiles } from '../../tasks-center/data';
import { firstAlias } from '../../tasks-center/note-display-name';
import {
	buildPeriodTraceSnapshot,
	resolvePeriodTraceBounds,
	type PeriodTraceFilter,
	type PeriodTraceNoteMeta,
	type PeriodTraceRoots,
	type PeriodTraceSnapshot,
	type PeriodTraceTaskMeta,
} from '../../tasks-center/period-trace-model';
import { inferTaskType } from '../../tasks-center/task-type-infer';
import { isTaskNoteFile } from '../../tasks-center/task-note-menu';

/** 项目级并发刻意取小，与 `task-links-snapshot.ts` 一致。 */
const PROJECT_SCAN_CONCURRENCY = 4;

export interface PeriodTraceLoaderDeps {
	tasksRootPath: string;
	inputRootPath: string;
	outputRootPath: string;
	outcomeRootPath: string;
	hiddenProjectNames: string[];
}

export type PeriodTraceLoadResult =
	| { status: 'root-missing'; snapshot: null }
	| { status: 'success'; snapshot: PeriodTraceSnapshot };

function displayTaskType(
	basename: string,
	projectName: string,
): 'date' | 'plan' | 'normal' {
	const inferred = inferTaskType(basename, projectName);
	return inferred === 'date' || inferred === 'plan' ? inferred : 'normal';
}

export async function loadPeriodTraceSnapshot(
	app: App,
	deps: PeriodTraceLoaderDeps,
	filter: PeriodTraceFilter,
	nowMs: number = Date.now(),
): Promise<PeriodTraceLoadResult> {
	const folderResult = listProjectFolders(app, deps.tasksRootPath);
	if (folderResult.status === 'root-missing') {
		return { status: 'root-missing', snapshot: null };
	}

	const hidden = new Set(deps.hiddenProjectNames);
	const projects = folderResult.projects.filter((p) => !hidden.has(p.name));
	const taskLists = await mapWithConcurrency(
		projects,
		PROJECT_SCAN_CONCURRENCY,
		async (project) =>
			listProjectTaskFiles(app, deps.tasksRootPath, project.name, {
				includeContent: false,
			}),
	);

	const tasks: PeriodTraceTaskMeta[] = [];
	const resolvedLinks: Record<string, Record<string, number>> = {};
	const linkPaths = new Set<string>();
	for (const list of taskLists) {
		for (const entry of list.tasks) {
			tasks.push({
				path: entry.path,
				title: entry.title,
				projectName: list.projectName,
				taskType: displayTaskType(entry.basename, list.projectName),
				ctime: entry.ctime,
				mtime: entry.mtime,
			});
			const links = app.metadataCache.resolvedLinks?.[entry.path];
			if (links) {
				resolvedLinks[entry.path] = links;
				for (const destPath of Object.keys(links)) linkPaths.add(destPath);
			}
		}
	}

	const notes: Record<string, PeriodTraceNoteMeta> = {};
	for (const path of linkPaths) {
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) continue;
		const alias =
			file.extension === 'md'
				? firstAlias(app.metadataCache.getFileCache(file)?.frontmatter)
				: undefined;
		notes[path] = {
			path: file.path,
			title: file.basename,
			...(alias ? { alias } : {}),
			subPath: file.path.replace(/\.md$/i, ''),
			mtime: file.stat.mtime,
			ctime: file.stat.ctime,
			kind: isTaskNoteFile(file, deps.tasksRootPath) ? 'task' : 'note',
		};
	}

	const roots: PeriodTraceRoots = {
		tasksRootPath: deps.tasksRootPath,
		inputRootPath: deps.inputRootPath,
		outputRootPath: deps.outputRootPath,
		outcomeRootPath: deps.outcomeRootPath,
	};
	const snapshot = buildPeriodTraceSnapshot({
		bounds: resolvePeriodTraceBounds(filter, nowMs),
		projects: projects.map((p) => p.name),
		tasks,
		resolvedLinks,
		notes,
		roots,
		hiddenProjectNames: [...hidden],
	});
	return { status: 'success', snapshot };
}
