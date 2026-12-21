/**
 * 项目笔记浏览窗口的入口装配（[[Plan-20261220-074922]] §4.6、[[Plan-20261220-094712]] M2）。
 *
 * 与 `task-links-entry.ts` 平行：读 view getter → 先发起快照 → 再开弹窗骨架。
 * 切换只改变弹窗浏览的项目，不改任务中心视图当前选中项目；切换后清空查询与
 * 三项收窄、`activeCategory` 回 `input`、收起预览、保留满幅状态。
 * 预览任务条目时的「查看相关链接」走 `openTaskLinks`：关项目窗并打开现有任务相关链接窗口。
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
	type LinkBrowserSnapshot,
} from '../../ui/task-links-modal';
import { createPreviewLinkHooks } from './link-preview-hooks';
import { buildProjectNotesSnapshot } from './project-notes-snapshot';
import { listProjectSwitchTargets } from './project-switch-targets';
import { openTaskLinksFromView } from './task-links-entry';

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

	const toLinkBrowserSnapshot = (
		projectName: string,
	): Promise<LinkBrowserSnapshot> => {
		const trimmed = projectName.trim();
		return buildProjectNotesSnapshot({
			app: view.app,
			projectName: trimmed,
			roots,
			sortMode: view.getTaskListSortMode(),
			customProperty: view.getTaskListCustomSortProperty(),
			customDirection: view.getTaskListCustomSortDirection(),
		}).then((projectSnapshot) => ({
			taskPath: '',
			selfKey: projectSnapshot.projectName,
			taskTitle: projectSnapshot.projectName || trimmed,
			parents: [],
			sections: projectSnapshot.sections,
			missingRoots: projectSnapshot.missingRoots,
		}));
	};

	new TaskLinksModal(view.app, {
		snapshot: toLinkBrowserSnapshot(project.name),
		categories: PROJECT_NOTE_CATEGORY_OPTIONS,
		initialCategory: 'input',
		bodiesMode: 'on-demand',
		errorKey: 'projectNotes.state.error',
		useNoteAliasTitle: true,
		buildSnapshot: toLinkBrowserSnapshot,
		listSwitchTargets: () => listProjectSwitchTargets(view),
		switchLabelKey: 'projectNotes.switch.label',
		switchPlaceholderKey: 'projectNotes.switch.placeholder',
		openTaskLinks: (taskPath) => {
			openTaskLinksFromView(view, taskPath);
		},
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
