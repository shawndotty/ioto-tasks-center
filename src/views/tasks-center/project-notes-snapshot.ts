/**
 * 项目笔记浏览窗口的数据快照（[[Plan-20261220-074922]] §4.3）。
 *
 * 与视图解耦：入参只有 App、项目名、四个根路径与排序模式；
 * 全程不读任何笔记正文（仅 `metadataCache` 与目录遍历）。
 */

import { TFile, TFolder, type App } from 'obsidian';

import type {
	ProjectNoteCategory,
	ProjectNotesSnapshot,
	TaskLinkEntry,
	TaskLinksRoots,
} from '../../tasks-center/types';
import type { TaskListSortMode } from '../../settings-types';
import { listProjectTaskFiles } from '../../tasks-center/data';
import { firstAlias } from '../../tasks-center/note-display-name';
import {
	buildProjectTaskEntries,
	collectProjectMetadataEntries,
	collectProjectOutcomeEntries,
	resolveOutcomeFolderNames,
	type ProjectNoteFileDescriptor,
} from '../../tasks-center/project-notes-index';
import { sortTasksForPresentation } from '../task-list-presentation';

export interface BuildProjectNotesSnapshotInput {
	app: App;
	projectName: string;
	roots: TaskLinksRoots;
	sortMode: TaskListSortMode;
}

export async function buildProjectNotesSnapshot(
	input: BuildProjectNotesSnapshotInput,
): Promise<ProjectNotesSnapshot> {
	const { app, roots } = input;
	const projectName = input.projectName.trim();
	const missingRoots: Partial<Record<ProjectNoteCategory, string>> = {};
	const emptySections: Record<ProjectNoteCategory, TaskLinkEntry[]> = {
		input: [],
		output: [],
		outcome: [],
		task: [],
	};

	if (projectName.length === 0) {
		return { projectName, sections: emptySections, missingRoots };
	}

	const inputRootFolder = getFolder(app, roots.inputRootPath);
	const outputRootFolder = getFolder(app, roots.outputRootPath);
	const outcomeRootFolder = getFolder(app, roots.outcomeRootPath);

	if (!inputRootFolder) {
		missingRoots.input = roots.inputRootPath;
	}
	if (!outputRootFolder) {
		missingRoots.output = roots.outputRootPath;
	}
	if (!outcomeRootFolder) {
		missingRoots.outcome = roots.outcomeRootPath;
	}

	const markdownDescriptors: ProjectNoteFileDescriptor[] = app.vault
		.getMarkdownFiles()
		.map((file) => {
			const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
			const projectRaw: unknown = frontmatter?.['Project'];
			const alias = firstAlias(frontmatter);
			return {
				path: file.path,
				title: file.basename,
				projectRaw,
				...(alias ? { alias } : {}),
				mtime: file.stat.mtime,
				ctime: file.stat.ctime,
			};
		});

	const inputEntries = inputRootFolder
		? collectProjectMetadataEntries(markdownDescriptors, {
				rootPath: roots.inputRootPath,
				projectName,
			})
		: [];
	const outputEntries = outputRootFolder
		? collectProjectMetadataEntries(markdownDescriptors, {
				rootPath: roots.outputRootPath,
				projectName,
			})
		: [];

	let outcomeEntries: TaskLinkEntry[] = [];
	if (outcomeRootFolder) {
		const folderNames = outcomeRootFolder.children
			.filter((child): child is TFolder => child instanceof TFolder)
			.map((folder) => folder.name);
		if (resolveOutcomeFolderNames(folderNames, projectName).length > 0) {
			const allFiles: ProjectNoteFileDescriptor[] = app.vault
				.getFiles()
				.map((file) => {
					const alias =
						file.extension === 'md'
							? firstAlias(
									app.metadataCache.getFileCache(file)?.frontmatter,
								)
							: undefined;
					return {
						path: file.path,
						title:
							file.extension === 'md' ? file.basename : file.name,
						...(alias ? { alias } : {}),
						mtime: file.stat.mtime,
						ctime: file.stat.ctime,
					};
				});
			outcomeEntries = collectProjectOutcomeEntries(allFiles, {
				outcomeRootPath: roots.outcomeRootPath,
				projectName,
				folderNames,
			});
		}
	}

	let taskEntries: TaskLinkEntry[] = [];
	const taskResult = await listProjectTaskFiles(
		app,
		roots.tasksRootPath,
		projectName,
		{ includeContent: false },
	);
	if (
		taskResult.status === 'root-missing' ||
		taskResult.status === 'project-missing'
	) {
		missingRoots.task = taskResult.projectPath;
	} else {
		const aliasByPath = new Map<string, string>();
		for (const task of taskResult.tasks) {
			const file = app.vault.getAbstractFileByPath(task.path);
			if (!(file instanceof TFile)) {
				continue;
			}
			const alias = firstAlias(
				app.metadataCache.getFileCache(file)?.frontmatter,
			);
			if (alias) {
				aliasByPath.set(task.path, alias);
			}
		}
		taskEntries = buildProjectTaskEntries(
			sortTasksForPresentation(taskResult.tasks, input.sortMode),
			aliasByPath,
		);
	}

	return {
		projectName,
		sections: {
			input: inputEntries,
			output: outputEntries,
			outcome: outcomeEntries,
			task: taskEntries,
		},
		missingRoots,
	};
}

function getFolder(app: App, path: string): TFolder | null {
	const folder = app.vault.getAbstractFileByPath(path);
	return folder instanceof TFolder ? folder : null;
}
