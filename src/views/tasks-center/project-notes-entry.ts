/**
 * 项目笔记浏览窗口的入口装配（[[Plan-20261220-074922]] §4.6）。
 *
 * 与 `task-links-entry.ts` 平行：读 view getter → 先发起快照 → 再开弹窗骨架。
 * 不传 `buildSnapshot` / `listSwitchTargets`：项目模式无「切换任务」与「查看相关链接」。
 */

import { TFile } from 'obsidian';

import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import type {
	ProjectFolderEntry,
	TaskLinksRoots,
} from '../../tasks-center/types';
import {
	TaskLinksModal,
	type LinkBrowserCategoryOption,
} from '../../ui/task-links-modal';
import { createPreviewLinkHooks } from './link-preview-hooks';
import { buildProjectNotesSnapshot } from './project-notes-snapshot';

const PROJECT_NOTE_CATEGORY_OPTIONS: readonly LinkBrowserCategoryOption[] = [
	{
		key: 'input',
		labelKey: 'projectNotes.tabs.input',
		emptyKey: 'projectNotes.empty.input',
	},
	{
		key: 'output',
		labelKey: 'projectNotes.tabs.output',
		emptyKey: 'projectNotes.empty.output',
	},
	{
		key: 'outcome',
		labelKey: 'projectNotes.tabs.outcome',
		emptyKey: 'projectNotes.empty.outcome',
	},
	{
		key: 'task',
		labelKey: 'projectNotes.tabs.task',
		emptyKey: 'projectNotes.empty.task',
		missingKey: 'projectNotes.state.taskFolderMissing',
	},
];

export function openProjectNotesFromView(
	view: IOTOTasksCenterView,
	project: ProjectFolderEntry,
): void {
	const roots: TaskLinksRoots = {
		tasksRootPath: view.getTasksRootPath(),
		inputRootPath: view.getInputRootPath(),
		outputRootPath: view.getOutputRootPath(),
		outcomeRootPath: view.getOutcomeRootPath(),
	};

	const snapshot = buildProjectNotesSnapshot({
		app: view.app,
		projectName: project.name,
		roots,
		sortMode: view.getTaskListSortMode(),
	}).then((projectSnapshot) => ({
		taskPath: '',
		taskTitle: project.name,
		parents: [],
		sections: projectSnapshot.sections,
		missingRoots: projectSnapshot.missingRoots,
	}));

	new TaskLinksModal(view.app, {
		snapshot,
		categories: PROJECT_NOTE_CATEGORY_OPTIONS,
		initialCategory: 'input',
		bodiesMode: 'background',
		errorKey: 'projectNotes.state.error',
		onOpenEntry: (entry, kind, line) => {
			const file = view.app.vault.getAbstractFileByPath(entry.path);
			if (!(file instanceof TFile)) {
				return;
			}
			void (kind === 'task'
				? view.openFileInPreview(file, { line })
				: view.openOutlinkFileInPreview(file, { line }));
		},
		...createPreviewLinkHooks(view.app, roots),
	}).open();
}
