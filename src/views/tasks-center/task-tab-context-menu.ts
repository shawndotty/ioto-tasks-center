import { Menu, Notice } from 'obsidian';

import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import { t } from '../../lang/helpter';
import {
	reorderCustomTaskFilterTabs,
	setTaskFilterTabVisible,
	type TaskFilterTab,
} from '../task-filter-tabs';
import { isCustomTaskFilterTabId } from '../task-custom-filter';
import { runAfterMenuCloses } from './menus';
import { openCustomTaskFilterModal } from '../../ui/open-custom-task-filter-modal';
import { listProjectFolders } from '../../tasks-center/data';

function runMenuWrite(run: () => Promise<void>): void {
	void run().catch((err: unknown) => {
		new Notice(err instanceof Error ? err.message : String(err));
	});
}

export function showTaskFilterTabContextMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
	tab: { key: TaskFilterTab; label: string },
): void {
	const menu = new Menu();
	const isCustom = isCustomTaskFilterTabId(tab.key);
	const visibleTabs = view.getVisibleTaskFilterTabs();
	const canHide = visibleTabs.length > 1;

	const hideAction = () => {
		runAfterMenuCloses(menu, () => {
			runMenuWrite(async () => {
				const next = setTaskFilterTabVisible(
					view.getHiddenTaskFilterTabs(),
					tab.key,
					false,
					view.getCustomTaskFilterTabs(),
				);
				await view.updateHiddenTaskFilterTabs(next);
			});
		});
	};

	if (!isCustom) {
		menu.addItem((item) => {
			item.setTitle(t('view.taskFilterTabMenu.hide'))
				.setIcon('eye-off')
				.setDisabled(!canHide)
				.onClick(hideAction);
		});
		menu.showAtMouseEvent(event);
		return;
	}

	menu.addItem((item) => {
		item.setTitle(t('view.taskFilterTabMenu.edit'))
			.setIcon('pencil')
			.onClick(() => {
				runAfterMenuCloses(menu, () => {
					const config = view
						.getCustomTaskFilterTabs()
						.find((item) => item.id === tab.key);
					if (!config) {
						return;
					}
					openCustomTaskFilterModal(view.app, {
						initialConfig: config,
						projectOptions: listProjectFolders(
							view.app,
							view.getTasksRootPath(),
						).projects.map((project) => project.name),
						getCurrent: () => view.getCustomTaskFilterTabs(),
						save: (next) => view.updateCustomTaskFilterTabs(next),
					});
				});
			});
	});

	menu.addItem((item) => {
		item.setTitle(t('view.taskFilterTabMenu.hide'))
			.setIcon('eye-off')
			.setDisabled(!canHide)
			.onClick(hideAction);
	});

	menu.addSeparator();

	const visibleCustom = visibleTabs.filter((item) =>
		isCustomTaskFilterTabId(item.key),
	);
	const idx = visibleCustom.findIndex((item) => item.key === tab.key);
	const prevId = idx > 0 ? visibleCustom[idx - 1]?.key : undefined;
	const nextId = idx >= 0 ? visibleCustom[idx + 1]?.key : undefined;

	menu.addItem((item) => {
		item.setTitle(t('view.taskFilterTabMenu.moveLeft'))
			.setIcon('arrow-left')
			.setDisabled(!prevId)
			.onClick(() => {
				if (!prevId) {
					return;
				}
				const targetId = prevId;
				runAfterMenuCloses(menu, () => {
					runMenuWrite(async () => {
						const nextCustom = reorderCustomTaskFilterTabs(
							view.getCustomTaskFilterTabs(),
							tab.key,
							targetId,
							'before',
						);
						await view.updateCustomTaskFilterTabs(nextCustom);
					});
				});
			});
	});

	menu.addItem((item) => {
		item.setTitle(t('view.taskFilterTabMenu.moveRight'))
			.setIcon('arrow-right')
			.setDisabled(!nextId)
			.onClick(() => {
				if (!nextId) {
					return;
				}
				const targetId = nextId;
				runAfterMenuCloses(menu, () => {
					runMenuWrite(async () => {
						const nextCustom = reorderCustomTaskFilterTabs(
							view.getCustomTaskFilterTabs(),
							tab.key,
							targetId,
							'after',
						);
						await view.updateCustomTaskFilterTabs(nextCustom);
					});
				});
			});
	});

	menu.addSeparator();

	menu.addItem((item) => {
		item.setTitle(t('settings.taskFilterTabs.custom.create'))
			.setIcon('plus')
			.onClick(() => {
				runAfterMenuCloses(menu, () => {
					openCustomTaskFilterModal(view.app, {
						projectOptions: listProjectFolders(
							view.app,
							view.getTasksRootPath(),
						).projects.map((project) => project.name),
						getCurrent: () => view.getCustomTaskFilterTabs(),
						save: (next) => view.updateCustomTaskFilterTabs(next),
					});
				});
			});
	});

	menu.showAtMouseEvent(event);
}
