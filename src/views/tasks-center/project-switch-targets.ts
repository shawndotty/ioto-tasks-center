/**
 * 项目笔记窗口「切换到其它项目」的候选来源（[[Plan-20261220-094712]] §三 M2）。
 *
 * `toProjectSwitchTargets` 是纯映射（可 jiti 单测）；`listProjectSwitchTargets`
 * 优先复用视图已加载的 `view.projects`，视图尚未加载时回退到目录扫描，
 * 与任务中心同口径（已过滤隐藏项目）。
 */

import type { LinkBrowserSwitchTarget } from '../../ui/note-browser/note-browser-modal';
import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import { listProjectFolders } from '../../tasks-center/data';
import { filterHiddenProjectEntries } from '../../tasks-center/project-sort';

export function toProjectSwitchTargets(
	projects: readonly { name: string }[],
): LinkBrowserSwitchTarget[] {
	return projects.map((project) => ({
		key: project.name,
		label: project.name,
	}));
}

export function listProjectSwitchTargets(
	view: IOTOTasksCenterView,
): readonly LinkBrowserSwitchTarget[] {
	if (view.projects.length > 0) {
		return toProjectSwitchTargets(view.projects);
	}
	return toProjectSwitchTargets(
		filterHiddenProjectEntries(
			listProjectFolders(view.app, view.getTasksRootPath()).projects,
			view.getHiddenProjectNames(),
		),
	);
}
