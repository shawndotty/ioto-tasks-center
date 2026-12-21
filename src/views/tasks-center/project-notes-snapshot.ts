/**
 * 项目笔记浏览窗口的数据快照（[[Plan-20261220-074922]] §4.3、[[Plan-20261220-123805]] M4）。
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
import type {
	TaskListCustomSortDirection,
	TaskListSortMode,
} from '../../settings-types';
import { listProjectTaskFiles } from '../../tasks-center/data';
import { firstAlias } from '../../tasks-center/note-display-name';
import {
	buildProjectTaskEntries,
	collectProjectMetadataEntries,
	collectProjectOutcomeEntries,
	isHiddenVaultPath,
	resolveOutcomeFolderNames,
	type ProjectNoteFileDescriptor,
} from '../../tasks-center/project-notes-index';
import { isPathInsideRoot } from '../../tasks-center/task-path';
import { sortTasksForPresentation } from '../task-list-presentation';

export interface BuildProjectNotesSnapshotInput {
	app: App;
	projectName: string;
	roots: TaskLinksRoots;
	sortMode: TaskListSortMode;
	/** 与主列表一致的自定义属性优先排序配置（缺省 = 关闭）。 */
	customProperty?: string;
	customDirection?: TaskListCustomSortDirection;
}

export async function buildProjectNotesSnapshot(
	input: BuildProjectNotesSnapshotInput,
): Promise<ProjectNotesSnapshot> {
	const { app, roots } = input;
	const projectName = input.projectName.trim();
	const missingRoots: Partial<Record<ProjectNoteCategory, string>> = {};
	const emptySections = (): Record<ProjectNoteCategory, TaskLinkEntry[]> => ({
		input: [],
		output: [],
		outcome: [],
		task: [],
	});

	if (projectName.length === 0) {
		return { projectName, sections: emptySections(), missingRoots };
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

	// 三个内容根全缺失：不扫库、不读 frontmatter，直接返回空快照。
	if (!inputRootFolder && !outputRootFolder && !outcomeRootFolder) {
		return { projectName, sections: emptySections(), missingRoots };
	}

	// 输入 / 输出一次遍历分流：先按路径前缀筛候选，再读 frontmatter / 别名。
	const descriptorByPath = new Map<string, ProjectNoteFileDescriptor>();
	const inputDescriptors: ProjectNoteFileDescriptor[] = [];
	const outputDescriptors: ProjectNoteFileDescriptor[] = [];
	if (inputRootFolder || outputRootFolder) {
		for (const file of app.vault.getMarkdownFiles()) {
			if (isHiddenVaultPath(file.path)) {
				continue;
			}
			const inInput =
				inputRootFolder !== null &&
				isPathInsideRoot(file.path, roots.inputRootPath);
			const inOutput =
				outputRootFolder !== null &&
				isPathInsideRoot(file.path, roots.outputRootPath);
			if (!inInput && !inOutput) {
				continue;
			}
			const descriptor = buildMarkdownDescriptor(app, file);
			descriptorByPath.set(file.path, descriptor);
			if (inInput) {
				inputDescriptors.push(descriptor);
			}
			if (inOutput) {
				outputDescriptors.push(descriptor);
			}
		}
	}

	const inputEntries = inputRootFolder
		? collectProjectMetadataEntries(inputDescriptors, {
				rootPath: roots.inputRootPath,
				projectName,
			})
		: [];
	const outputEntries = outputRootFolder
		? collectProjectMetadataEntries(outputDescriptors, {
				rootPath: roots.outputRootPath,
				projectName,
			})
		: [];

	let outcomeEntries: TaskLinkEntry[] = [];
	if (outcomeRootFolder) {
		const childFolders = outcomeRootFolder.children.filter(
			(child): child is TFolder => child instanceof TFolder,
		);
		const folderNames = childFolders.map((folder) => folder.name);
		const matchedFolderNames = resolveOutcomeFolderNames(
			folderNames,
			projectName,
		);
		if (matchedFolderNames.length > 0) {
			const matchedSet = new Set(matchedFolderNames);
			const outcomeFiles = new Set<TFile>();
			for (const folder of childFolders) {
				if (matchedSet.has(folder.name)) {
					collectSubtreeFiles(folder, outcomeFiles);
				}
			}
			const outcomeDescriptors: ProjectNoteFileDescriptor[] = [];
			for (const file of outcomeFiles) {
				if (isHiddenVaultPath(file.path)) {
					continue;
				}
				const reused = descriptorByPath.get(file.path);
				if (reused) {
					outcomeDescriptors.push(reused);
					continue;
				}
				if (file.extension === 'md') {
					const descriptor = buildMarkdownDescriptor(app, file);
					descriptorByPath.set(file.path, descriptor);
					outcomeDescriptors.push(descriptor);
				} else {
					outcomeDescriptors.push({
						path: file.path,
						title: file.name,
						mtime: file.stat.mtime,
						ctime: file.stat.ctime,
					});
				}
			}
			outcomeEntries = collectProjectOutcomeEntries(outcomeDescriptors, {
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
			sortTasksForPresentation(taskResult.tasks, {
				sortMode: input.sortMode,
				customProperty: input.customProperty,
				customDirection: input.customDirection,
			}),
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

function buildMarkdownDescriptor(
	app: App,
	file: TFile,
): ProjectNoteFileDescriptor {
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
}

function collectSubtreeFiles(folder: TFolder, out: Set<TFile>): void {
	for (const child of folder.children) {
		if (child instanceof TFolder) {
			collectSubtreeFiles(child, out);
		} else if (child instanceof TFile) {
			out.add(child);
		}
	}
}

function getFolder(app: App, path: string): TFolder | null {
	const folder = app.vault.getAbstractFileByPath(path);
	return folder instanceof TFolder ? folder : null;
}
