import {
	ExtraButtonComponent,
	Setting,
	type ToggleComponent,
} from 'obsidian';
import { t } from '../../lang/helpter';
import {
	getTaskFilterTabDefinitions,
	isTaskFilterTab,
	resolveVisibleTaskFilterTabs,
	setTaskFilterTabVisible,
	type TaskFilterTab,
} from '../../views/task-filter-tabs';
import {
	compileCustomTaskFilter,
} from '../../views/task-custom-filter';
import type { CustomTaskFilterTabConfig } from '../../settings-types';
import type { TaskFileEntry } from '../../tasks-center/types';
import type { IOTOTasksCenterView } from '../../views/iotoTasksCenterView';
import type IOTOTasksCenter from '../../main';
import { ConfirmModal } from '../confirmModal';
import { TaskCustomFilterModal } from '../taskCustomFilterModal';
import { getCustomTaskFilterSummary } from './custom-filter-summary';

// 字符串字面量避免 settings → view → settings 的值级循环依赖。
const TASKS_CENTER_VIEW_TYPE = 'IOTOTasksCenter';

function setupIconExtraButton(
	button: ExtraButtonComponent,
	icon: string,
	label: string,
): ExtraButtonComponent {
	button.setIcon(icon).setTooltip(label);
	button.extraSettingsEl.ariaLabel = label;
	return button;
}

function getPreviewView(
	plugin: IOTOTasksCenter,
): IOTOTasksCenterView | undefined {
	const leaves = plugin.app.workspace.getLeavesOfType(
		TASKS_CENTER_VIEW_TYPE,
	);
	if (leaves.length === 0) {
		return undefined;
	}
	const recentLeaf = plugin.app.workspace.getMostRecentLeaf();
	const activeLeaf =
		recentLeaf && leaves.includes(recentLeaf) ? recentLeaf : null;
	const orderedLeaves = activeLeaf && leaves.includes(activeLeaf)
		? [activeLeaf, ...leaves.filter((leaf) => leaf !== activeLeaf)]
		: leaves;
	const firstView = orderedLeaves[0]?.view;
	return firstView as IOTOTasksCenterView | undefined;
}

function collectPropertyKeySuggestions(plugin: IOTOTasksCenter): string[] {
	const keys = new Set<string>(['Project', 'Plan', 'tags']);
	for (const leaf of plugin.app.workspace.getLeavesOfType(
		TASKS_CENTER_VIEW_TYPE,
	)) {
		const view = leaf.view as IOTOTasksCenterView | undefined;
		if (!view || !Array.isArray(view.tasks)) {
			continue;
		}
		for (const task of view.tasks) {
			for (const key of Object.keys(task.propertyValues ?? {})) {
				keys.add(key);
			}
			for (const key of Object.keys(view.getCustomTaskFilterProps(task))) {
				if (key !== 'position') {
					keys.add(key);
				}
			}
		}
	}
	return Array.from(keys).sort((left, right) => left.localeCompare(right));
}

export function renderTaskFilterTabsSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
): void {
	new Setting(containerEl)
		.setName(t('settings.heading.taskFilterTabs'))
		.setHeading();

	containerEl.createEl('p', {
		cls: 'setting-item-description',
		text: t('settings.taskFilterTabs.desc'),
	});

	const bodyEl = containerEl.createDiv();
	let toggleEntries: Array<{ id: string; toggle: ToggleComponent }> = [];

	const syncToggleState = (): void => {
		const hiddenIds = plugin.settings.hiddenTaskFilterTabs;
		const customTabs = plugin.settings.customTaskFilterTabs ?? [];
		const visibleTabs = resolveVisibleTaskFilterTabs(
			hiddenIds,
			customTabs,
		);
		const visibleKeys = new Set<string>(visibleTabs.map((tab) => tab.key));
		for (const entry of toggleEntries) {
			const isVisible = visibleKeys.has(entry.id);
			entry.toggle.setValue(isVisible);
			entry.toggle.setDisabled(isVisible && visibleTabs.length === 1);
		}
	};

	const openEditor = (initialConfig?: CustomTaskFilterTabConfig): void => {
		new TaskCustomFilterModal(plugin.app, {
			initialConfig,
			propertyKeySuggestions: collectPropertyKeySuggestions(plugin),
			getPreview: (draft) => {
				const view = getPreviewView(plugin);
				if (!view) {
					return null;
				}
				const matcher = compileCustomTaskFilter(draft);
				const count = view.tasks.filter((task: TaskFileEntry) =>
					matcher(task, view.getCustomTaskFilterProps(task)),
				).length;
				return {
					count,
					total: view.tasks.length,
					projectLabel: view.selectedProject ?? '',
				};
			},
			onSave: async (config) => {
				const current = plugin.settings.customTaskFilterTabs ?? [];
				const next = initialConfig
					? current.map((item) =>
							item.id === config.id ? config : item,
						)
					: [...current, config];
				await plugin.updateCustomTaskFilterTabs(next);
				renderBody();
			},
		}).open();
	};

	const renderBody = (): void => {
		bodyEl.empty();
		toggleEntries = [];
		const customTabs = plugin.settings.customTaskFilterTabs ?? [];

		for (const definition of getTaskFilterTabDefinitions()) {
			if (!isTaskFilterTab(definition.id)) {
				continue;
			}
			const tabId = definition.id;
			new Setting(bodyEl)
				.setName(t(`task.filter.${tabId}`))
				.setDesc(t(`settings.taskFilterTabs.${tabId}.desc`))
				.addToggle((toggle) => {
					toggle
						.setValue(
							!plugin.settings.hiddenTaskFilterTabs.includes(tabId),
						)
						.onChange(async (value) => {
							const next = setTaskFilterTabVisible(
								plugin.settings.hiddenTaskFilterTabs,
								tabId,
								value,
								customTabs,
							);
							await plugin.updateHiddenTaskFilterTabs(next);
							syncToggleState();
						});
					toggleEntries.push({ id: tabId, toggle });
				});
		}

		new Setting(bodyEl)
			.setName(t('settings.taskFilterTabs.custom.heading'))
			.setHeading();
		bodyEl.createEl('p', {
			cls: 'setting-item-description',
			text: t('settings.taskFilterTabs.custom.desc'),
		});
		new Setting(bodyEl).addButton((button) =>
			button
				.setButtonText(t('settings.taskFilterTabs.custom.create'))
				.setCta()
				.onClick(() => openEditor()),
		);

		if (customTabs.length === 0) {
			bodyEl.createEl('p', {
				cls: 'setting-item-description',
				text: t('settings.taskFilterTabs.custom.empty'),
			});
		}

		customTabs.forEach((config, index) => {
			const setting = new Setting(bodyEl)
				.setName(config.label)
				.setDesc(getCustomTaskFilterSummary(config));

			setting.addToggle((toggle) => {
				toggle
					.setValue(
						!plugin.settings.hiddenTaskFilterTabs.includes(config.id),
					)
					.onChange(async (value) => {
						const next = setTaskFilterTabVisible(
							plugin.settings.hiddenTaskFilterTabs,
							config.id as TaskFilterTab,
							value,
							customTabs,
						);
						await plugin.updateHiddenTaskFilterTabs(next);
						syncToggleState();
					});
				toggleEntries.push({ id: config.id, toggle });
			});

			setting.addExtraButton((button) => {
				setupIconExtraButton(
					button,
					'pencil',
					t('settings.taskFilterTabs.custom.edit'),
				).onClick(() => openEditor(config));
			});

			setting.addExtraButton((button) => {
				setupIconExtraButton(
					button,
					'arrow-up',
					t('settings.taskFilterTabs.custom.moveUp'),
				)
					.setDisabled(index === 0)
					.onClick(async () => {
						if (index === 0) {
							return;
						}
						const next = [...customTabs];
						[next[index - 1], next[index]] = [
							next[index] as CustomTaskFilterTabConfig,
							next[index - 1] as CustomTaskFilterTabConfig,
						];
						await plugin.updateCustomTaskFilterTabs(next);
						renderBody();
					});
			});

			setting.addExtraButton((button) => {
				setupIconExtraButton(
					button,
					'arrow-down',
					t('settings.taskFilterTabs.custom.moveDown'),
				)
					.setDisabled(index === customTabs.length - 1)
					.onClick(async () => {
						if (index >= customTabs.length - 1) {
							return;
						}
						const next = [...customTabs];
						[next[index], next[index + 1]] = [
							next[index + 1] as CustomTaskFilterTabConfig,
							next[index] as CustomTaskFilterTabConfig,
						];
						await plugin.updateCustomTaskFilterTabs(next);
						renderBody();
					});
			});

			setting.addExtraButton((button) => {
				setupIconExtraButton(
					button,
					'trash-2',
					t('settings.taskFilterTabs.custom.delete'),
				).onClick(async () => {
					const confirmed = await new ConfirmModal(
						plugin.app,
						t('settings.taskFilterTabs.custom.deleteTitle'),
						{
							descriptionText: t(
								'settings.taskFilterTabs.custom.deleteDesc',
								[config.label],
							),
							confirmButtonText: t(
								'settings.taskFilterTabs.custom.delete',
							),
							cancelButtonText: t('modal.taskCustomFilter.cancel'),
						},
					).openAndConfirm();
					if (!confirmed) {
						return;
					}
					const remaining = customTabs.filter(
						(item) => item.id !== config.id,
					);
					await plugin.updateCustomTaskFilterTabs(remaining);
					renderBody();
				});
			});
		});

		syncToggleState();
	};

	renderBody();
}
