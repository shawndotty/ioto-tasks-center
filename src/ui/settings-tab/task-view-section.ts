import { Notice, Platform, Setting } from 'obsidian';
import {
	DEFAULT_CUSTOM_THEMES_FOLDER,
	customStyleId,
	type ThemeValidationError,
} from '../../custom-themes/schema';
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
import { openThemesFolder } from './themes-folder-open';

/**
 * 「任务视图」标签页：视图行为（5）/ 外观（1 + 自定义主题管理）/ 导出图片（5）。
 *
 * 导出图片改设置**无需**即时刷视图，下一次导出时才读取（provider 惰性求值）。
 */
export function renderTaskViewSection(
	containerEl: HTMLElement,
	plugin: IOTOTasksCenter,
): void {
	renderViewBehaviorSection(containerEl, plugin);
	renderAppearanceSection(containerEl, plugin);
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
): void {
	new Setting(containerEl)
		.setName(t('settings.heading.appearance'))
		.setHeading();

	const hooks: AppearanceSectionHooks = {};
	let appearanceDropdown: {
		setValue(value: string): unknown;
	} | null = null;
	let appearanceSelectEl: HTMLSelectElement | null = null;
	const refreshDropdown = (): void => {
		if (!appearanceSelectEl || !appearanceDropdown) return;
		const latestThemes = plugin.customThemeLoader?.getThemes() ?? [];
		appearanceSelectEl.empty();
		addAppearanceDropdownOptions(
			appearanceSelectEl,
			getAppearanceStyleEntries(latestThemes),
		);
		appearanceDropdown.setValue(plugin.settings.appearanceStyle);
	};
	hooks.refreshDropdown = refreshDropdown;

	const themes = plugin.customThemeLoader?.getThemes() ?? [];
	const entries = getAppearanceStyleEntries(themes);

	new Setting(containerEl)
		.setName(t('settings.appearanceStyle.name'))
		.setDesc(t('settings.appearanceStyle.desc'))
		.addDropdown((dropdown) => {
			appearanceDropdown = dropdown;
			appearanceSelectEl = dropdown.selectEl;
			addAppearanceDropdownOptions(dropdown.selectEl, entries);
			dropdown
				.setValue(plugin.settings.appearanceStyle)
				.onChange(async (value) => {
					const latestThemes = plugin.customThemeLoader?.getThemes() ?? [];
					if (!isAppearanceStyleId(value, latestThemes)) {
						return;
					}

					await plugin.updateAppearanceStyle(value);
					hooks.onAppearanceStyleChanged?.();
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

	renderCustomThemeManagementSection(containerEl, plugin, hooks);
}

interface AppearanceSectionHooks {
	/** 外观下拉切换后同步导出行描述。 */
	onAppearanceStyleChanged?: () => void;
	/** 主题表变化后刷新外观下拉选项与选中值。 */
	refreshDropdown?: () => void;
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
	hooks: AppearanceSectionHooks,
): void {
	const loader = plugin.customThemeLoader;
	if (!loader) return;
	const sectionEl = containerEl.createDiv({
		cls: 'ioto-custom-theme-manager',
	});
	let draftJson = '';
	let lastCreateErrors: ThemeValidationError[] = [];

	const updateExportDesc = (descSetting: Setting | null): void => {
		if (!descSetting) return;
		const liveId = customStyleId(plugin.settings.appearanceStyle);
		descSetting.setDesc(
			liveId
				? `${liveId}.json`
				: t('settings.customTheme.exportNone'),
		);
	};

	const render = (): void => {
		sectionEl.empty();
		const errors = loader.getErrors();
		const warnings = loader.getWarnings();
		const themes = loader.getThemes();

		new Setting(sectionEl)
			.setName(t('settings.customTheme.section'))
			.setHeading();

		new Setting(sectionEl)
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
						lastCreateErrors = [];
						try {
							await loader.rescan();
							new Notice(
								t('notice.customTheme.rescanDone', [
									String(loader.getThemes().length),
									String(loader.getErrors().length),
								]),
							);
						} catch (error) {
							new Notice(
								t('notice.customTheme.rescanFailed', [
									String(error),
								]),
							);
						} finally {
							render();
						}
					}),
			);

		const commitFolder = async (raw: string): Promise<void> => {
			let result;
			try {
				result = await plugin.updateCustomThemesFolder(raw);
			} catch (error) {
				new Notice(
					t('notice.customTheme.folderPathInvalid', [
						raw,
						String(error),
					]),
				);
				render();
				return;
			}
			if (!result.ok) {
				new Notice(
					t('notice.customTheme.folderPathInvalid', [
						raw,
						t(`settings.customTheme.folderPathError.${result.error}`),
					]),
				);
				render();
				return;
			}
			new Notice(
				t('notice.customTheme.folderPathChanged', [result.path]),
			);
			render();
		};

		new Setting(sectionEl)
			.setName(t('settings.customTheme.folderPath'))
			.setDesc(
				`${t('settings.customTheme.folderPathDesc')} ${t('settings.customTheme.folderOpened')} ${t('settings.customTheme.folderBoundary')}`,
			)
			.addText((text) => {
				text
					.setPlaceholder(DEFAULT_CUSTOM_THEMES_FOLDER)
					.setValue(
						plugin.settings.customThemesFolder ??
							DEFAULT_CUSTOM_THEMES_FOLDER,
					);
				text.inputEl.addEventListener('change', () => {
					void commitFolder(text.inputEl.value);
				});
				text.inputEl.addEventListener('keydown', (event) => {
					if (event.key === 'Enter') {
						event.preventDefault();
						text.inputEl.blur();
					} else if (event.key === 'Escape') {
						text.inputEl.value = loader.getFolderPath();
						text.inputEl.blur();
					}
				});
			})
			.addButton((button) =>
				button
					.setButtonText(t('settings.customTheme.folderPathReset'))
					.onClick(() => {
						void commitFolder(DEFAULT_CUSTOM_THEMES_FOLDER);
					}),
			)
			.addButton((button) =>
				button
					.setButtonText(t('settings.customTheme.openFolder'))
					.onClick(async () => {
						let folderPath = loader.getFolderPath();
						try {
							folderPath = await loader.ensureFolder();
							const opened = await openThemesFolder(
								plugin.app,
								folderPath,
							);
							if (opened) return;
							new Notice(
								Platform.isMobile
									? t(
											'notice.customTheme.folderPathOnly',
											[folderPath],
										)
									: t(
											'notice.customTheme.folderOpenFailed',
											[folderPath],
										),
							);
						} catch (error) {
							console.error(
								'[IOTO Task Center] open themes folder failed',
								error,
							);
							new Notice(
								t('notice.customTheme.folderOpenFailed', [
									folderPath,
								]),
							);
						}
					}),
			);

		new Setting(sectionEl)
			.setName(t('settings.customTheme.supportNote'))
			.setDesc(t('settings.customTheme.supportNoteDesc'));

		if (errors.length > 0) {
			new Setting(sectionEl)
				.setName(t('settings.customTheme.errors'))
				.setHeading();
			const list = sectionEl.createDiv({
				cls: 'ioto-custom-theme-errors',
			});
			for (const item of errors) {
				const block = list.createDiv();
				block.createEl('strong', { text: item.file });
				for (const error of item.errors) {
					block.createDiv({
						text: `${error.field}: ${error.message}`,
					});
				}
			}
		}

		if (warnings.length > 0) {
			new Setting(sectionEl)
				.setName(t('settings.customTheme.warnings'))
				.setHeading();
			const list = sectionEl.createDiv({
				cls: 'ioto-custom-theme-warnings',
			});
			for (const item of warnings) {
				const block = list.createDiv();
				block.createEl('strong', { text: item.file });
				for (const warning of item.warnings) {
					block.createDiv({
						text: `${warning.field}: ${warning.message}`,
					});
				}
			}
		}

		const submitDraft = async (selectAfter: boolean): Promise<void> => {
			let result;
			try {
				result = await loader.createTheme(draftJson);
			} catch (error) {
				const message = String(error);
				lastCreateErrors = [{ field: '$', message }];
				new Notice(
					t('settings.customTheme.createFailed', [message]),
				);
				render();
				return;
			}
			if (!result.ok) {
				const first = result.errors[0];
				lastCreateErrors = result.errors;
				new Notice(
					t('settings.customTheme.createFailed', [
						first
							? `${first.field}: ${first.message}`
							: 'unknown',
					]),
				);
				render();
				return;
			}
			lastCreateErrors = [];
			draftJson = '';
			new Notice(
				t('settings.customTheme.created', [result.id ?? '']),
			);
			if (selectAfter && result.id) {
				await plugin.updateAppearanceStyle(`custom:${result.id}`);
			}
			render();
		};

		new Setting(sectionEl)
			.setName(t('settings.customTheme.pasteName'))
			.setDesc(t('settings.customTheme.pasteDesc'))
			.addTextArea((area) =>
				area
					.setPlaceholder('{ "schemaVersion": 1, ... }')
					.setValue(draftJson)
					.onChange((value) => {
						draftJson = value;
					}),
			)
			.addButton((button) =>
				button
					.setButtonText(t('settings.customTheme.create'))
					.onClick(() => submitDraft(false)),
			)
			.addButton((button) =>
				button
					.setButtonText(
						t('settings.customTheme.createAndSelect'),
					)
					.onClick(() => submitDraft(true)),
			);

		new Setting(sectionEl)
			.setName(t('settings.customTheme.copyAgentSpec'))
			.setDesc(t('settings.customTheme.copyAgentSpecDesc'))
			.addButton((button) =>
				button
					.setButtonText(t('settings.customTheme.copyAgentSpec'))
					.onClick(async () => {
						try {
							await navigator.clipboard.writeText(
								loader.getAgentSpec({
									folderPath: loader.getFolderPath(),
								}),
							);
							new Notice(
								t('notice.customTheme.specCopied'),
							);
						} catch {
							new Notice(
								t('notice.customTheme.specCopyFailed'),
							);
						}
					}),
			);

		const initialId = customStyleId(plugin.settings.appearanceStyle);
		const exportSetting = new Setting(sectionEl)
			.setName(t('settings.customTheme.exportJson'))
			.setDesc(
				initialId
					? `${initialId}.json`
					: t('settings.customTheme.exportNone'),
			)
			.addButton((button) =>
				button
					.setButtonText(t('settings.customTheme.exportJson'))
					.onClick(async () => {
						const currentId = customStyleId(
							plugin.settings.appearanceStyle,
						);
						if (!currentId) {
							new Notice(
								t('settings.customTheme.exportNone'),
							);
							return;
						}
						const raw = await loader.exportTheme(currentId);
						if (!raw) {
							new Notice(
								t('settings.customTheme.exportNone'),
							);
							return;
						}
						try {
							await navigator.clipboard.writeText(raw);
							new Notice(
								t('settings.customTheme.exported'),
							);
						} catch {
							new Notice(
								t('settings.customTheme.exportFailed'),
							);
						}
					}),
			);
		hooks.onAppearanceStyleChanged = () => {
			updateExportDesc(exportSetting);
		};

		new Setting(sectionEl)
			.setName(t('settings.customTheme.selfCheck'))
			.setDesc(t('settings.customTheme.selfCheckStatic'))
			.addButton((button) =>
				button
					.setButtonText(t('settings.customTheme.selfCheck'))
					.onClick(() => {
						const currentId = customStyleId(
							plugin.settings.appearanceStyle,
						);
						const result = loader.selfCheck(currentId);
						const failed = result.items.filter(
							(item) => !item.ok,
						);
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

		if (lastCreateErrors.length > 0) {
			const box = sectionEl.createDiv({
				cls: 'ioto-custom-theme-create-errors',
			});
			for (const error of lastCreateErrors) {
				box.createDiv({
					text: `${error.field}: ${error.message}`,
				});
			}
		}

		hooks.refreshDropdown?.();
	};

	loader.setSettingsUiListener(render);
	render();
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
