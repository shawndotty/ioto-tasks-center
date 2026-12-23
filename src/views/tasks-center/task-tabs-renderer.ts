import { Menu, setIcon } from 'obsidian';

import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import { t } from '../../lang/helpter';
import { isCustomTaskFilterTabId } from '../task-custom-filter';
import { markActiveMenuItem } from './helpers';
import {
	applyAllSubtaskFold,
	getAllSubtaskFoldState,
} from './all-subtask-fold';
import { buildDirectChildTasksForCurrentProject } from './task-list-queries';
import { showTaskFilterTabContextMenu } from './task-tab-context-menu';
import {
	bindCustomTaskTabDrag,
	shouldSuppressTaskTabClick,
} from './task-tab-drag';

export function renderTaskTabs(
	view: IOTOTasksCenterView,
	container: HTMLElement,
): void {
	const tabBarEl = container.createDiv({
		cls: 'ioto-tasks-center__tabs-bar',
	});

	if (view.isCompactLayout) {
		renderCompactTaskFilterSwitcher(view, tabBarEl);
	} else {
		const taskFilterTabs = view.getVisibleTaskFilterTabs();
		const tabListEl = tabBarEl.createDiv({
			cls: 'ioto-tasks-center__tabs ioto-tasks-center__tabs-list',
		});
		const counts = view.getTaskFilterCounts();

		for (const tab of taskFilterTabs) {
			const tabButtonEl = tabListEl.createEl('button', {
				cls: 'ioto-tasks-center__tab',
			});
			tabButtonEl.type = 'button';
			tabButtonEl.dataset.tabKey = tab.key;
			if (isCustomTaskFilterTabId(tab.key)) {
				tabButtonEl.addClass('is-custom');
				bindCustomTaskTabDrag(view, tabButtonEl, tabListEl, tab.key);
			}
			tabButtonEl.createSpan({
				cls: 'ioto-tasks-center__tab-label',
				text: tab.label,
			});
			tabButtonEl.createSpan({
				cls: 'ioto-tasks-center__tab-count',
				text: `${counts[tab.key]}`,
			});

			if (tab.key === view.activeTaskFilterTab) {
				tabButtonEl.addClass('is-active');
			}

			tabButtonEl.addEventListener('click', () => {
				if (shouldSuppressTaskTabClick()) {
					return;
				}
				if (tab.key === view.activeTaskFilterTab) {
					return;
				}

				view.activeTaskFilterTab = tab.key;
				view.render();
			});

			tabButtonEl.addEventListener('contextmenu', (event: MouseEvent) => {
				event.preventDefault();
				event.stopPropagation();
				showTaskFilterTabContextMenu(view, event, tab);
			});
		}
	}

	const settingsContainerEl = tabBarEl.createDiv({
		cls: 'ioto-tasks-center__tabs-settings',
	});
	// 常驻的批量编辑开关：进入后原地变成高亮的「×」，位置永不移动，
	// 也是退出批量模式的唯一出口（栏内不再放退出按钮，避免两个出口互相稀释）。
	const batchActive = view.isBatchEditMode;
	const batchEditButtonEl = settingsContainerEl.createEl('button', {
		cls: 'ioto-tasks-center__tab-batch-edit-button',
	});
	batchEditButtonEl.type = 'button';
	batchEditButtonEl.toggleClass('is-active', batchActive);
	batchEditButtonEl.setAttribute(
		'aria-pressed',
		batchActive ? 'true' : 'false',
	);
	const batchEditLabel = batchActive
		? t('view.exitBatchEditMode')
		: t('view.enterBatchEditMode');
	batchEditButtonEl.ariaLabel = batchEditLabel;
	batchEditButtonEl.title = batchEditLabel;
	setIcon(batchEditButtonEl, batchActive ? 'x' : 'check-square');
	// 必须走同一个 `toggleBatchEditMode()`：退出时的清空选择等副作用都在那里。
	batchEditButtonEl.addEventListener('click', () => {
		view.toggleBatchEditMode();
	});

	// 「折叠 / 展开全部子任务」二态按钮：常驻在批量编辑按钮与设置按钮之间。
	// 作用域取全量父任务（不是可见任务），过滤 / 搜索态切换后姿态一致。
	// 状态不缓存：renderTaskTabs 每次 view.render() 都重建，判据只读集合。
	const foldButtonEl = settingsContainerEl.createEl('button', {
		cls: 'ioto-tasks-center__tab-all-subtask-fold-button',
	});
	foldButtonEl.type = 'button';
	const parentPaths = [...buildDirectChildTasksForCurrentProject(view).keys()];
	const { canFold, allCollapsed } = getAllSubtaskFoldState(
		parentPaths,
		view.collapsedSubtaskParents,
	);
	const foldEnabled = view.getShowTaskHierarchy() && canFold;
	foldButtonEl.disabled = !foldEnabled;
	const foldLabel = t(
		allCollapsed ? 'command.expandAllSubtasks' : 'command.collapseAllSubtasks',
	);
	foldButtonEl.ariaLabel = foldLabel;
	foldButtonEl.title = foldLabel;
	foldButtonEl.setAttribute('aria-pressed', allCollapsed ? 'true' : 'false');
	setIcon(
		foldButtonEl,
		allCollapsed ? 'chevrons-up-down' : 'chevrons-down-up',
	);
	foldButtonEl.addEventListener('click', () => {
		applyAllSubtaskFold(parentPaths, view.collapsedSubtaskParents);
		view.render();
	});

	const settingsButtonEl = settingsContainerEl.createEl('button', {
		cls: 'ioto-tasks-center__tab-settings-button',
	});
	settingsButtonEl.type = 'button';
	settingsButtonEl.ariaLabel = t('view.taskListSettings');
	settingsButtonEl.title = t('view.taskListSettings');
	setIcon(settingsButtonEl, 'sliders-horizontal');
	settingsButtonEl.addEventListener('click', (event: MouseEvent) => {
		view.showTaskPresentationMenu(event);
	});
}

function renderCompactTaskFilterSwitcher(
	view: IOTOTasksCenterView,
	tabBarEl: HTMLElement,
): void {
	// 只剩一个可选 tab 时切无可切，整个 switcher 不渲染（右侧 gear 按钮照常）。
	if (view.getVisibleTaskFilterTabs().length <= 1) {
		return;
	}

	const { label, visible } = view.getTaskFilterSwitcherTexts();
	const switcherEl = tabBarEl.createEl('button', {
		cls: 'ioto-tasks-center__task-filter-switcher',
	});
	switcherEl.type = 'button';
	switcherEl.ariaLabel = label;
	switcherEl.title = label;

	switcherEl.createSpan({
		cls: 'ioto-tasks-center__task-filter-switcher-name',
		text: visible,
	});

	// 图标表示「可切换」，不表示「已筛选」：因此不随活动 tab 变化，也不需要读给 AT。
	const iconEl = switcherEl.createSpan({
		cls: 'ioto-tasks-center__task-filter-switcher-icon',
	});
	setIcon(iconEl, 'chevrons-up-down');
	iconEl.setAttribute('aria-hidden', 'true');

	switcherEl.addEventListener('click', (event: MouseEvent) => {
		showTaskFilterSwitcherMenu(view, event);
	});
}

function showTaskFilterSwitcherMenu(
	view: IOTOTasksCenterView,
	event: MouseEvent,
): void {
	const counts = view.getTaskFilterCounts();
	const menu = new Menu();
	for (const tab of view.getVisibleTaskFilterTabs()) {
		const isActive = tab.key === view.activeTaskFilterTab;
		menu.addItem((item) => {
			item.setTitle(
				t('view.taskFilterSwitcher.menuItem', [
					tab.label,
					String(counts[tab.key]),
				]),
			);
			if (isActive) {
				item.setIcon('check');
				// 默认图标是 .menu-item 的首个子节点（标题左侧）；打标后由 styles.css
				// 用 order 把勾排到「任务名（任务数）」之后。
				markActiveMenuItem(item);
			}
			item.onClick(() => {
				if (isActive) {
					return;
				}

				view.activeTaskFilterTab = tab.key;
				view.render();
			});
		});
	}

	menu.showAtMouseEvent(event);
}
