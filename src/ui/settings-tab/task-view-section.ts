import { Notice, Setting } from 'obsidian';
import { customStyleId, type CustomThemeManifest } from '../../custom-themes/schema';
import { DEFAULT_EXPORT_SCALE } from '../../export';
import { t } from '../../lang/helpter';
import { DEFAULT_SETTINGS, DEFAULT_EXPORT_IMAGE_FIXED_WIDTH } from '../../settings-types';
import {
	getAppearanceStyleEntries,
	getTaskFileLinkViewOptions,
	getTaskViewExportWidthModeOptions,
	getTasksCenterAppearanceModeOptions,
	isAppearanceStyleId,
	isTaskFileLinkViewMode,
	isTaskViewExportWidthMode,
	isTasksCenterAppearanceMode,
	type AppearanceStyleEntry,
} from '../../settings-options';
import type IOTOTasksCenter from '../../main';

/**
 * 「任务视图」标签页：视图行为（5）/ 外观（1 + 自定义主题管理）/ 导出图片（5）。
 *
 * 导出图片改设置**无需**即时刷视图，下一次导出时才读取（provider 惰性求值）。
 */
export function renderTaskViewSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
	refresh?: () => void,
): void {
	renderViewBehaviorSection(containerEl, plugin);
	renderAppearanceSection(containerEl, plugin, refresh);
	renderExportImageSection(containerEl, plugin);
}

function renderViewBehaviorSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
): void {
	new Setting(containerEl)
		.setName(t('settings.heading.taskViewBehavior'))
		.setHeading();

	new Setting(containerEl)
		.setName(t('settings.useIOTOTaskViewAsDefault.name'))
		.setDesc(t('settings.useIOTOTaskViewAsDefault.desc'))
		.addToggle((toggle) =>
			toggle
				.setValue(plugin.settings.useIOTOTaskViewAsDefault)
				.onChange(async (value) => {
					await plugin.updateUseIOTOTaskViewAsDefault(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.taskFileLinkView.name'))
		.setDesc(t('settings.taskFileLinkView.desc'))
		.addDropdown((dropdown) => {
			const taskFileLinkViewOptions = getTaskFileLinkViewOptions();
			for (const [value, label] of Object.entries(
				taskFileLinkViewOptions,
			)) {
				dropdown.addOption(value, label);
			}

			dropdown
				.setValue(plugin.settings.taskFileLinkView)
				.onChange(async (value) => {
					if (!isTaskFileLinkViewMode(value)) {
						return;
					}

					await plugin.updateTaskFileLinkView(value);
				});
		});

	new Setting(containerEl)
		.setName(t('settings.showViewToggleButton.name'))
		.setDesc(t('settings.showViewToggleButton.desc'))
		.addToggle((toggle) =>
			toggle
				.setValue(plugin.settings.showViewToggleButton)
				.onChange(async (value) => {
					await plugin.updateShowViewToggleButton(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.showTaskViewShortcutHelpButton.name'))
		.setDesc(t('settings.showTaskViewShortcutHelpButton.desc'))
		.addToggle((toggle) =>
			toggle
				.setValue(plugin.settings.showTaskViewShortcutHelpButton)
				.onChange(async (value) => {
					await plugin.updateShowTaskViewShortcutHelpButton(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.recentTaskCount.name'))
		.setDesc(t('settings.recentTaskCount.desc'))
		.addText((text) =>
			text
				.setPlaceholder(String(DEFAULT_SETTINGS.recentTaskCount))
				.setValue(String(plugin.settings.recentTaskCount))
				.onChange(async (value) => {
					await plugin.updateRecentTaskCount(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.showTaskViewDeleteButtonOnDesktop.name'))
		.setDesc(t('settings.showTaskViewDeleteButtonOnDesktop.desc'))
		.addToggle((toggle) =>
			toggle
				.setValue(plugin.settings.showTaskViewDeleteButtonOnDesktop)
				.onChange(async (value) => {
					await plugin.updateShowTaskViewDeleteButtonOnDesktop(value);
				}),
		);
}

function renderAppearanceSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
	refresh?: () => void,
): void {
	new Setting(containerEl)
		.setName(t('settings.heading.appearance'))
		.setHeading();

	const themes = plugin.customThemeLoader?.getThemes() ?? [];
	const entries = getAppearanceStyleEntries(themes);

	new Setting(containerEl)
		.setName(t('settings.appearanceStyle.name'))
		.setDesc(t('settings.appearanceStyle.desc'))
		.addDropdown((dropdown) => {
			addAppearanceDropdownOptions(dropdown.selectEl, entries);
			dropdown
				.setValue(plugin.settings.appearanceStyle)
				.onChange(async (value) => {
					if (!isAppearanceStyleId(value, themes)) {
						return;
					}

					await plugin.updateAppearanceStyle(value);
				});
		});

	new Setting(containerEl)
		.setName(t('settings.tasksCenterAppearance.name'))
		.setDesc(t('settings.tasksCenterAppearance.desc'))
		.addDropdown((dropdown) => {
			const options = getTasksCenterAppearanceModeOptions();
			for (const [value, label] of Object.entries(options)) {
				dropdown.addOption(value, label);
			}

			dropdown
				.setValue(plugin.settings.tasksCenterAppearanceMode)
				.onChange(async (value) => {
					if (!isTasksCenterAppearanceMode(value)) {
						return;
					}

					await plugin.updateTasksCenterAppearanceMode(value);
				});
		});

	renderCustomThemeManagementSection(containerEl, plugin, refresh);
}

function addAppearanceDropdownOptions(
	selectEl: HTMLSelectElement,
	entries: AppearanceStyleEntry[],
): void {
	for (const entry of entries.filter((item) => item.builtin)) {
			const option = activeDocument.createElement('option');
			option.value = entry.value;
			option.textContent = entry.label;
			selectEl.appendChild(option);
		}
		const custom = entries.filter((item) => !item.builtin);
		if (custom.length === 0) return;
		const group = activeDocument.createElement('optgroup');
		group.label = t('settings.customTheme.customGroup');
		for (const entry of custom) {
			const option = activeDocument.createElement('option');
		option.value = entry.value;
		option.textContent = entry.label;
		group.appendChild(option);
	}
	selectEl.appendChild(group);
}

function renderCustomThemeManagementSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
	refresh?: () => void,
): void {
	const loader = plugin.customThemeLoader;
	if (!loader) return;
	const errors = loader.getErrors();
	const themes: CustomThemeManifest[] = loader.getThemes();

	new Setting(containerEl)
		.setName(t('settings.customTheme.section'))
		.setHeading();

	new Setting(containerEl)
		.setName(t('settings.customTheme.status'))
		.setDesc(
			t('settings.customTheme.statusValue', [
				String(themes.length),
				String(errors.length),
			]),
		)
		.addButton((button) =>
			button
				.setButtonText(t('settings.customTheme.rescan'))
				.onClick(async () => {
					await loader.rescan();
					refresh?.();
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.customTheme.folderPath'))
		.setDesc(`${loader.getFolderPath()} — ${t('settings.customTheme.folderOpened')}`)
		.addButton((button) =>
			button
				.setButtonText(t('settings.customTheme.openFolder'))
				.onClick(async () => {
					const folderPath = await loader.ensureFolder();
					try {
						const appWithCommands = plugin.app as unknown as {
							commands?: { executeCommand: (id: string) => Promise<unknown> };
						};
						await appWithCommands.commands?.executeCommand('file-explorer:open');
						plugin.app.workspace.trigger('file-explorer:reveal-file', folderPath);
					} catch {
						// 降级：上方描述已展示文件夹路径，可手动在文件列表打开。
					}
					refresh?.();
				}),
		);

	if (errors.length > 0) {
		new Setting(containerEl)
			.setName(t('settings.customTheme.errors'))
			.setHeading();
		const list = containerEl.createDiv({ cls: 'ioto-custom-theme-errors' });
		for (const item of errors) {
			const block = list.createDiv();
			block.createEl('strong', { text: item.file });
			for (const error of item.errors) {
				block.createDiv({ text: `${error.field}: ${error.message}` });
			}
		}
	}

	let draftJson = '';
	new Setting(containerEl)
		.setName(t('settings.customTheme.pasteName'))
		.setDesc(t('settings.customTheme.pasteDesc'))
		.addTextArea((area) =>
			area
				.setPlaceholder('{ "schemaVersion": 1, ... }')
				.onChange((value) => {
					draftJson = value;
				}),
		)
		.addButton((button) =>
			button
				.setButtonText(t('settings.customTheme.create'))
				.onClick(async () => {
					const result = await loader.createTheme(draftJson);
					if (!result.ok) {
						const first = result.errors[0];
						new Notice(
							t('settings.customTheme.createFailed', [
								first ? `${first.field}: ${first.message}` : 'unknown',
							]),
						);
						return;
					}
					new Notice(t('settings.customTheme.created', [result.id ?? '']));
					refresh?.();
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.customTheme.copyAgentSpec'))
		.setDesc(t('settings.customTheme.copyAgentSpecDesc'))
		.addButton((button) =>
			button
				.setButtonText(t('settings.customTheme.copyAgentSpec'))
				.onClick(async () => {
					try {
						await navigator.clipboard.writeText(loader.getAgentSpec());
						new Notice(t('notice.customTheme.specCopied'));
					} catch {
						new Notice(t('notice.customTheme.specCopyFailed'));
					}
				}),
		);

	const currentId = customStyleId(plugin.settings.appearanceStyle);
	new Setting(containerEl)
		.setName(t('settings.customTheme.exportJson'))
		.setDesc(
			currentId
				? `${currentId}.json`
				: t('settings.customTheme.exportNone'),
		)
		.addButton((button) =>
			button
				.setButtonText(t('settings.customTheme.exportJson'))
				.onClick(async () => {
					if (!currentId) {
						new Notice(t('settings.customTheme.exportNone'));
						return;
					}
					const raw = await loader.exportTheme(currentId);
					if (!raw) {
						new Notice(t('settings.customTheme.exportNone'));
						return;
					}
					try {
						await navigator.clipboard.writeText(raw);
						new Notice(t('settings.customTheme.exported'));
					} catch {
						new Notice(t('settings.customTheme.exportFailed'));
					}
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.customTheme.selfCheck'))
		.addButton((button) =>
			button
				.setButtonText(t('settings.customTheme.selfCheck'))
				.onClick(() => {
					const result = loader.selfCheck(currentId);
					const failed = result.items.filter((item) => !item.ok);
					if (failed.length === 0) {
						new Notice(
							t('settings.customTheme.selfCheckPassed', [
								String(result.items.length),
							]),
						);
						return;
					}
					new Notice(
						t('settings.customTheme.selfCheckFailed', [
							failed
								.map(
									(item) =>
										`${t(`settings.customTheme.check.${item.name}`)}${item.detail ? `: ${item.detail}` : ''}`,
								)
								.join('; '),
						]),
					);
				}),
		);
}

function renderExportImageSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
): void {
	new Setting(containerEl)
		.setName(t('settings.exportImage.section'))
		.setHeading();

	new Setting(containerEl)
		.setName(t('settings.exportImage.widthMode.name'))
		.setDesc(t('settings.exportImage.widthMode.desc'))
		.addDropdown((dropdown) => {
			const options = getTaskViewExportWidthModeOptions();
			for (const [value, label] of Object.entries(options)) {
				dropdown.addOption(value, label);
			}

			dropdown
				.setValue(plugin.settings.exportImageWidthMode)
				.onChange(async (value) => {
					if (!isTaskViewExportWidthMode(value)) {
						return;
					}

					await plugin.updateExportImageWidthMode(value);
				});
		});

	new Setting(containerEl)
		.setName(t('settings.exportImage.fixedWidth.name'))
		.setDesc(t('settings.exportImage.fixedWidth.desc'))
		.addText((text) =>
			text
				.setPlaceholder(String(DEFAULT_EXPORT_IMAGE_FIXED_WIDTH))
				.setValue(String(plugin.settings.exportImageFixedWidth))
				.onChange(async (value) => {
					await plugin.updateExportImageFixedWidth(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.exportImage.scale.name'))
		.setDesc(t('settings.exportImage.scale.desc'))
		.addText((text) =>
			text
				.setPlaceholder(String(DEFAULT_EXPORT_SCALE))
				.setValue(String(plugin.settings.exportImageScale))
				.onChange(async (value) => {
					await plugin.updateExportImageScale(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.exportImage.header.name'))
		.setDesc(t('settings.exportImage.header.desc'))
		.addToggle((toggle) =>
			toggle
				.setValue(plugin.settings.exportImageWithHeader)
				.onChange(async (value) => {
					await plugin.updateExportImageWithHeader(value);
				}),
		);

	new Setting(containerEl)
		.setName(t('settings.exportImage.footer.name'))
		.setDesc(t('settings.exportImage.footer.desc'))
		.addToggle((toggle) =>
			toggle
				.setValue(plugin.settings.exportImageWithFooter)
				.onChange(async (value) => {
					await plugin.updateExportImageWithFooter(value);
				}),
		);
}
