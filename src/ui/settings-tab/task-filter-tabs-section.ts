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
import type { CustomTaskFilterTabConfig } from '../../settings-types';
import type IOTOTasksCenter from '../../main';
import { ConfirmModal } from '../confirmModal';
import { openCustomTaskFilterModal } from '../open-custom-task-filter-modal';
import { listProjectFolders } from '../../tasks-center/data';
import {
	getCustomTaskFilterScopeSummary,
	getCustomTaskFilterSummary,
	truncateCustomFilterSummary,
} from './custom-filter-summary';

function setupIconExtraButton(
	button: ExtraButtonComponent,
	icon: string,
	label: string,
): ExtraButtonComponent {
	button.setIcon(icon).setTooltip(label);
	button.extraSettingsEl.ariaLabel = label;
	return button;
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
		openCustomTaskFilterModal(plugin.app, {
			initialConfig,
			projectOptions: listProjectFolders(
				plugin.app,
				plugin.settings.tasksRootPath,
			).projects.map((project) => project.name),
			getCurrent: () => plugin.settings.customTaskFilterTabs ?? [],
			save: (next) => plugin.updateCustomTaskFilterTabs(next),
			onSaved: () => renderBody(),
		});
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
			const fullSummary = getCustomTaskFilterSummary(config);
			const scope = getCustomTaskFilterScopeSummary(config);
			const descText = scope
				? `${scope.descPrefix} · ${fullSummary}`
				: fullSummary;
			const setting = new Setting(bodyEl)
				.setName(config.label)
				.setDesc(truncateCustomFilterSummary(descText));
			setting.descEl.title = scope
				? `${scope.fullTitle}\n${fullSummary}`
				: fullSummary;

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
