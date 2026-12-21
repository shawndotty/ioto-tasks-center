import { Menu, Notice, TFile } from 'obsidian';

import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import { t } from '../../lang/helpter';
import type {
	ProjectFolderEntry,
	TaskFileEntry,
} from '../../tasks-center/types';

import { TASK_PRIORITY_VALUES } from '../../tasks-center/task-priority';
import { moveTaskNoteToProject } from '../../tasks-center/task-note-project-move';
import type { TaskCreationType } from '../../tasks-center/task-template-config';
import type { TaskListTimeFilter } from '../../settings';
import { TaskNameModal } from '../../ui/taskNameModal';
import { TaskListCustomSortModal } from '../../ui/taskListCustomSortModal';
import { batchAssignUpTask } from './batch-edit-operations';
import { removeDraggedTaskParent } from './drag-controller';
import { openTaskLinksFromView } from './task-links-entry';
import { openProjectNotesFromView } from './project-notes-entry';
import {
	getProjectListGroupModeOptions,
	getProjectListSortModeOptions,
	getTaskListCustomSortDirectionOptions,
	getTaskListGroupModeOptions,
	getTaskListSortModeOptions,
} from '../../settings';
import {
	PROJECT_LIST_GROUP_MODE_ORDER,
	PROJECT_LIST_SORT_MODE_ORDER,
	TASK_LIST_GROUP_MODE_ORDER,
	TASK_LIST_SORT_MODE_ORDER,
} from './constants';
import {
	getTaskCreationOptions,
	getTaskPriorityVisibilityOptions,
	getTaskHierarchyVisibilityOptions,
	formatPriorityMenuTitle,
	formatMenuOptionTitle,
} from './helpers';

// 菜单项点击后，把"关闭菜单 + 实际 vault 写入"整体延后到本次点按完整结束之后再执行。
// 两个原因：
//  1) 移动端点按菜单项时若同步移除浮层，本次点按会"穿透"到下方的「⋯」按钮，使菜单
//     以旧状态被重新打开（表现：设置已生效，但菜单不消失、且仍显示旧状态）。
//  2) 写入触发的 modify 事件会销毁作为菜单锚点的行元素，若菜单仍打开会导致浮层无法
//     卸载、行尾「⋯」卡死。
const MENU_ACTION_DEFER_DELAY_MS = 50;

/** 关闭菜单 + 执行动作，整体延后到本次点按结束之后（成因见常量上方注释）。 */
export function runAfterMenuCloses(menu: Menu, run: () => void): void {
	window.setTimeout(() => {
		if (typeof menu.hide === 'function') {
			menu.hide();
		}
		// 兜底：移动端 Obsidian 的 Menu.hide() 有时不会把浮层从 DOM 中移除。
		const el = (menu as unknown as { containerEl?: HTMLElement }).containerEl;
		if (el && el.isShown()) {
			el.detach();
		}
		run();
	}, MENU_ACTION_DEFER_DELAY_MS);
}

export function showProjectContextMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
	project: ProjectFolderEntry,
): void {
	const menu = new Menu();
	const isArchived = view.getHiddenProjectNames().includes(project.name);
	const batchConfig = view.getBatchTemplateConfig();
	const canBatchCreate =
		batchConfig.enabled && batchConfig.templates.length > 0;

	// 只读查看入口独立成组（无图标，遵循同文件查看类菜单的既定惯例）。
	menu.addItem((item) =>
		item.setTitle(t('view.projectMenu.viewProjectNotes')).onClick(() => {
			runAfterMenuCloses(menu, () => {
				openProjectNotesFromView(view, project);
			});
		}),
	);
	menu.addSeparator();

	menu.addItem((item) =>
		item.setTitle(t('view.projectMenu.editSpec')).onClick(() => {
			void view.openProjectSpecByProject(project);
		}),
	);

	menu.addItem((item) =>
		item.setTitle(t('view.projectMenu.editCategory')).onClick(() => {
			runAfterMenuCloses(menu, () => {
				void view.openProjectCategoryPicker(project);
			});
		}),
	);

	menu.addItem((item) =>
		item
			.setTitle(
				isArchived
					? t('view.projectMenu.unarchive')
					: t('view.projectMenu.archive'),
			)
			.onClick(() => {
				runAfterMenuCloses(menu, () => {
					void view.setProjectHidden(project.name, !isArchived);
				});
			}),
	);

	if (canBatchCreate) {
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t('view.projectMenu.batchCreateTasks'))
				.onClick(() => {
					runAfterMenuCloses(menu, () => {
						// 已是当前项目就跳过切换：`selectProject` 会把列表滚回顶部，
						// 而窄屏下目标项目本来就是当前项目。
						const ensureSelected =
							project.name === view.selectedProject
								? Promise.resolve()
								: view.selectProject(project.name);
						void ensureSelected.then(() =>
							view.triggerBatchCreateFromTemplate(),
						);
					});
				}),
		);
	}

	menu.showAtMouseEvent(event);
}

export function showProjectPresentationMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
): void {
	const projectListSortModeOptions = getProjectListSortModeOptions();
	const projectListGroupModeOptions = getProjectListGroupModeOptions();
	const menu = new Menu();
	const currentSortMode = view.getProjectListSortMode();
	const currentGroupMode = view.getProjectListGroupMode();

	for (const sortMode of PROJECT_LIST_SORT_MODE_ORDER) {
		const label = projectListSortModeOptions[sortMode];
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.sort'),
						label,
						sortMode === currentSortMode,
					),
				)
				.onClick(() => {
					void view
						.updateProjectListSortMode(sortMode)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t('view.notice.updateProjectSortFailed');
							new Notice(message);
						});
				}),
		);
	}

	menu.addSeparator();

	for (const groupMode of PROJECT_LIST_GROUP_MODE_ORDER) {
		const label = projectListGroupModeOptions[groupMode];
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.group'),
						label,
						groupMode === currentGroupMode,
					),
				)
				.onClick(() => {
					void view
						.updateProjectListGroupMode(groupMode)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t('view.notice.updateProjectGroupFailed');
							new Notice(message);
						});
				}),
		);
	}

	menu.showAtMouseEvent(event);
}

function openTaskListCustomSortModal(view: IOTOTasksCenterView): void {
	new TaskListCustomSortModal(view.app, {
		initialProperty: view.getTaskListCustomSortProperty(),
		initialDirection: view.getTaskListCustomSortDirection(),
		onSave: async (property, direction) => {
			await view.updateTaskListCustomSortProperty(property);
			await view.updateTaskListCustomSortDirection(direction);
		},
	}).open();
}

export function showTaskPresentationMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
): void {
	const taskListSortModeOptions = getTaskListSortModeOptions();
	const taskListGroupModeOptions = getTaskListGroupModeOptions();
	const menu = new Menu();
	const currentSortMode = view.getTaskListSortMode();
	const currentGroupMode = view.getTaskListGroupMode();
	const currentShowTaskPriority = view.getShowTaskPriority();
	const currentShowTaskHierarchy = view.getShowTaskHierarchy();

	for (const sortMode of TASK_LIST_SORT_MODE_ORDER) {
		const label = taskListSortModeOptions[sortMode];
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.sort'),
						label,
						sortMode === currentSortMode,
					),
				)
				.onClick(() => {
					void view
						.updateTaskListSortMode(sortMode)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t('view.notice.updateTaskSortFailed');
							new Notice(message);
						});
				}),
		);
	}

	const currentCustomSortProperty = view.getTaskListCustomSortProperty();
	const currentCustomSortDirection = view.getTaskListCustomSortDirection();
	const customSortDirectionOptions = getTaskListCustomSortDirectionOptions();

	menu.addSeparator();

	if (currentCustomSortProperty) {
		menu.addItem((item) =>
			item
				.setTitle(
					t('task.sort.customPropertyCurrent', [
						currentCustomSortProperty,
						customSortDirectionOptions[currentCustomSortDirection],
					]),
				)
				.setDisabled(true),
		);
		menu.addItem((item) =>
			item
				.setTitle(t('task.sort.customPropertyEdit'))
				.onClick(() => {
					runAfterMenuCloses(menu, () => {
						openTaskListCustomSortModal(view);
					});
				}),
		);
		menu.addItem((item) =>
			item
				.setTitle(t('task.sort.customPropertyClear'))
				.onClick(() => {
					runAfterMenuCloses(menu, () => {
						void view
							.updateTaskListCustomSortProperty('')
							.catch((error: unknown) => {
								const message =
									error instanceof Error
										? error.message
										: t('view.notice.updateTaskSortFailed');
								new Notice(message);
							});
					});
				}),
		);
	} else {
		menu.addItem((item) =>
			item
				.setTitle(t('task.sort.customPropertyMenu'))
				.onClick(() => {
					runAfterMenuCloses(menu, () => {
						openTaskListCustomSortModal(view);
					});
				}),
		);
	}

	menu.addSeparator();

	for (const groupMode of TASK_LIST_GROUP_MODE_ORDER) {
		const label = taskListGroupModeOptions[groupMode];
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.group'),
						label,
						groupMode === currentGroupMode,
					),
				)
				.onClick(() => {
					void view
						.updateTaskListGroupMode(groupMode)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t('view.notice.updateTaskGroupFailed');
							new Notice(message);
						});
				}),
		);
	}

	menu.addSeparator();
	for (const visibilityOption of getTaskPriorityVisibilityOptions()) {
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.priority'),
						visibilityOption.label,
						visibilityOption.show === currentShowTaskPriority,
					),
				)
				.onClick(() => {
					void view
						.updateShowTaskPriority(visibilityOption.show)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t(
											'view.notice.updateTaskPriorityDisplayFailed',
										);
							new Notice(message);
						});
				}),
		);
	}

	menu.addSeparator();
	for (const hierarchyOption of getTaskHierarchyVisibilityOptions()) {
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.hierarchy'),
						hierarchyOption.label,
						hierarchyOption.show === currentShowTaskHierarchy,
					),
				)
				.onClick(() => {
					void view
						.updateShowTaskHierarchy(hierarchyOption.show)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t(
											'view.notice.updateTaskHierarchyFailed',
										);
							new Notice(message);
						});
				}),
		);
	}

	menu.addSeparator();

	const currentTimeFilter = view.getTaskListTimeFilter();
	const filterOptions: Array<{
		key: TaskListTimeFilter;
		label: string;
	}> = [
		{ key: 'none', label: t('menu.filter.none') },
		{ key: 'created-week', label: t('menu.filter.createdWeek') },
		{ key: 'created-two-weeks', label: t('menu.filter.createdTwoWeeks') },
		{ key: 'created-month', label: t('menu.filter.createdMonth') },
		{
			key: 'created-calendar-week',
			label: t('menu.filter.createdCalendarWeek'),
		},
		{
			key: 'created-calendar-month',
			label: t('menu.filter.createdCalendarMonth'),
		},
		{ key: 'updated-week', label: t('menu.filter.updatedWeek') },
		{ key: 'updated-two-weeks', label: t('menu.filter.updatedTwoWeeks') },
		{ key: 'updated-month', label: t('menu.filter.updatedMonth') },
		{
			key: 'updated-calendar-week',
			label: t('menu.filter.updatedCalendarWeek'),
		},
		{
			key: 'updated-calendar-month',
			label: t('menu.filter.updatedCalendarMonth'),
		},
	];

	for (const option of filterOptions) {
		menu.addItem((item) =>
			item
				.setTitle(
					formatMenuOptionTitle(
						t('menu.category.filter'),
						option.label,
						option.key === currentTimeFilter,
					),
				)
				.onClick(() => {
					void view
						.updateTaskListTimeFilter(option.key)
						.catch((error: unknown) => {
							const message =
								error instanceof Error
									? error.message
									: t('view.notice.updateTimeFilterFailed');
							new Notice(message);
						});
				}),
		);
	}

	menu.showAtMouseEvent(event);
}

export function showTaskPriorityMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
	task: TaskFileEntry,
): void {
	const menu = new Menu();
	const enabledTypes = view.getEnabledTaskCreationTypes();
	const normalizedEnabledTypes =
		enabledTypes.length > 0
			? enabledTypes
			: getTaskCreationOptions().map((option) => option.key);

	// 菜单项点击后，先让本次点按完整结束，再关闭菜单并执行真正的 vault 写入
	//（实现与成因见模块级 `runAfterMenuCloses`）。
	const runMenuAction = (run: () => void): void =>
		runAfterMenuCloses(menu, run);

	menu.addItem((item) =>
		item
			.setTitle(
				task.starred
					? t('view.taskCoreMenu.clear')
					: t('view.taskCoreMenu.set'),
			)
			.onClick(() => {
				runMenuAction(() => {
					if (task.starred) {
						void view.clearTaskStarred(task);
						return;
					}

					void view.updateTaskStarred(task);
				});
			}),
	);
	menu.addSeparator();

	// 查看类入口独立成段，放在「添加子任务」之前，远离重命名/删除这组破坏性操作；
	// 只读操作不加图标（macOS 原生菜单会丢图标，见下方 rename 的同款理由）；
	// 必须走 runMenuAction：菜单浮层还开着时 open() 会把 Modal 压在菜单下面。
	menu.addItem((item) =>
		item.setTitle(t('view.taskMenu.showTaskLinks')).onClick(() => {
			runMenuAction(() => openTaskLinksFromView(view, task.path));
		}),
	);
	menu.addSeparator();

	// 把当前任务笔记移动到其他项目（[[Plan-20261205-113955]] §P2 ③）。
	// 文件列表 / 标签页 ⋯ / 内部链接右键的同名入口在 main.ts 的 file-menu 事件里，
	// 两处只做「拿文件 → 调同一个 orchestrator」，不在这里复制写盘逻辑。
	const noteFile = view.app.vault.getAbstractFileByPath(task.path);
	if (noteFile instanceof TFile) {
		menu.addItem((item) =>
			item
				.setTitle(t('view.iotoTaskView.noteMenu.moveToProject'))
				.onClick(() => {
					runMenuAction(() => {
						void moveTaskNoteToProject(
							view.app,
							view.getTasksRootPath(),
							noteFile,
							view.getHiddenProjectNames(),
							view.getOutcomeRootPath(),
						);
					});
				}),
		);
		menu.addSeparator();
	}

	menu.addItem((item) => {
		item.setTitle(t('view.taskMenu.addSubtask'));

		if (normalizedEnabledTypes.length === 1) {
			const onlyType = normalizedEnabledTypes[0];
			if (!onlyType) {
				return;
			}
			item.onClick(() => {
				void view.handleCreateSubtask(task, onlyType);
			});
			return;
		}

		if (typeof item.setSubmenu !== 'function') {
			item.onClick(() => {
				view.showTaskSubtaskTypeMenu(
					event,
					task,
					normalizedEnabledTypes,
				);
			});
			return;
		}

		try {
			const subMenu = item.setSubmenu();
			const menuOptions = getTaskCreationOptions().filter((option) =>
				normalizedEnabledTypes.includes(option.key),
			);
			const resolvedMenuOptions =
				menuOptions.length > 0 ? menuOptions : getTaskCreationOptions();
			for (const option of resolvedMenuOptions) {
				subMenu.addItem((subItem) =>
					subItem.setTitle(option.label).onClick(() => {
						void view.handleCreateSubtask(task, option.key);
					}),
				);
			}
		} catch {
			item.onClick(() => {
				view.showTaskSubtaskTypeMenu(
					event,
					task,
					normalizedEnabledTypes,
				);
			});
		}
	});
	menu.addSeparator();

	// 已有父任务时，提供"移除父任务"（重设父子关系）入口：
	// 桌面端免去拖到专属放置区的操作，移动端此前根本无此能力。
	if (task.upTaskTitles.length > 0) {
		menu.addItem((item) =>
			item
				.setTitle(t('view.taskMenu.removeParent'))
				.onClick(() => {
					void removeDraggedTaskParent(view, task.path);
				}),
		);
		menu.addSeparator();
	}

	if (typeof task.priority === 'number') {
		menu.addItem((item) =>
			item.setTitle(t('view.taskPriorityMenu.clear')).onClick(() => {
				runMenuAction(() => void view.clearTaskPriority(task));
			}),
		);
		menu.addSeparator();
	}

	for (const priority of TASK_PRIORITY_VALUES) {
		menu.addItem((item) =>
			item
				.setTitle(
					formatPriorityMenuTitle(
						priority,
						task.priority === priority,
					),
				)
				.onClick(() => {
					runMenuAction(() =>
						void view.updateTaskPriority(task, priority),
					);
				}),
		);
	}

	menu.addSeparator();
	// 不设图标：菜单图标是否渲染取决于平台/渲染模式（macOS 走原生菜单会丢弃图标），
	// 同一菜单里只有这一项带图标，会在 Windows 上单独出现一个「孤零零的铅笔」而与 macOS 不一致。
	// 菜单内其余项都没有图标，这里保持一致，不再调用 setIcon。
	menu.addItem((item) =>
		item.setTitle(t('view.taskMenu.rename')).onClick(() => {
			runMenuAction(() => void view.renameTask(task));
		}),
	);
	menu.addItem((item) =>
		item.setTitle(t('view.taskMenu.delete')).onClick(() => {
			void view.confirmAndDeleteTask(task);
		}),
	);

	menu.showAtMouseEvent(event);
}

export function showTaskSubtaskTypeMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
	parentTask: TaskFileEntry,
	enabledTypes: TaskCreationType[],
): void {
	const menu = new Menu();
	const menuOptions = getTaskCreationOptions().filter((option) =>
		enabledTypes.includes(option.key),
	);
	const resolvedMenuOptions =
		menuOptions.length > 0 ? menuOptions : getTaskCreationOptions();
	for (const option of resolvedMenuOptions) {
		menu.addItem((item) =>
			item.setTitle(option.label).onClick(() => {
				void view.handleCreateSubtask(parentTask, option.key);
			}),
		);
	}

	menu.showAtPosition({
		x: event.clientX + 12,
		y: event.clientY,
	});
}

export async function showBatchAssignUpTaskModal(
	view: IOTOTasksCenterView,
): Promise<void> {
	const selectedPaths = view.selectedTaskPaths;
	const seen = new Set<string>();
	const suggestions = view.tasks
		.filter(
			(task) =>
				!selectedPaths.has(task.path) &&
				task.title.length > 0 &&
				!seen.has(task.title) &&
				seen.add(task.title),
		)
		.map((task) => task.title);

	const parentTitle = await new TaskNameModal(
		view.app,
		t('modal.batchAssignUpTask.title'),
		t('modal.batchAssignUpTask.placeholder'),
		{
			descriptionText: t('modal.batchAssignUpTask.desc'),
			confirmButtonText: t('modal.batchAssignUpTask.confirm'),
			suggestions,
		},
	).openAndGetValue();
	if (!parentTitle) {
		return;
	}
	await batchAssignUpTask(view, parentTitle);
}
