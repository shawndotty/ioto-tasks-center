/**
 * 自定义主题加载器：唯一允许 `import 'obsidian'` 的 custom-themes 模块。
 *
 * 职责：vault 主题文件夹扫描、去抖事件热更新、`<style>` 注入与卸载清理、
 * 粘贴新建 / 导出 / 自检。见 [[Plan-20261229-194827]] S4/S9。
 */

import { normalizePath, Notice, TFile, TFolder, type App, type Plugin } from 'obsidian';
import { compileAllThemes, compileThemeCss, THEME_ROOT_SELECTOR_LIST } from './compiler';
import { CUSTOM_THEME_AGENT_SPEC } from './agent-spec';
import {
	CUSTOM_THEME_CLASS_PREFIX,
	CUSTOM_THEME_STYLE_ID,
	DEFAULT_CUSTOM_THEMES_FOLDER,
	type CustomThemeManifest,
	type ThemeValidationError,
} from './schema';
import { customThemeRegistry, type RegisteredTheme } from './registry';
import { parseColor, validateThemeManifest } from './validator';

export interface CustomThemeFileError {
	file: string;
	errors: ThemeValidationError[];
}

export interface CreateThemeResult {
	ok: boolean;
	id?: string;
	errors: ThemeValidationError[];
}

export type SelfCheckName = 'noTheme' | 'canvasOpaque' | 'checkboxRule' | 'canvasBackground';

export interface ThemeSelfCheckItem {
	name: SelfCheckName;
	ok: boolean;
	detail: string;
}

export interface ThemeSelfCheckResult {
	ok: boolean;
	items: ThemeSelfCheckItem[];
}

const RESCAN_DEBOUNCE_MS = 300;

export class CustomThemeLoader {
	private onThemesChanged: (() => void) | null = null;
	private styleEl: HTMLStyleElement | null = null;
	private errors: CustomThemeFileError[] = [];
	private rescanTimer: number | null = null;
	private rescanRunning: Promise<void> | null = null;

	constructor(
		private readonly app: App,
		private readonly plugin: Plugin,
		private readonly getFolder: () => string = () => DEFAULT_CUSTOM_THEMES_FOLDER,
	) {}

	setOnThemesChanged(callback: (() => void) | null): void {
		this.onThemesChanged = callback;
	}

	getFolderPath(): string {
		const configured = this.getFolder();
		const cleaned = normalizePath(configured || DEFAULT_CUSTOM_THEMES_FOLDER);
		return cleaned || DEFAULT_CUSTOM_THEMES_FOLDER;
	}

	/** 挂载 `<style id="...">`、vault 事件与卸载清理。 */
	attach(): void {
		if (!this.styleEl) {
			// 自定义主题编译产物在运行时生成，无法写进静态 styles.css。
			const style = activeDocument.createElement('style');
			style.id = CUSTOM_THEME_STYLE_ID;
			activeDocument.head.appendChild(style);
			this.styleEl = style;
			this.plugin.register(() => {
				style.remove();
				if (this.rescanTimer !== null) {
					window.clearTimeout(this.rescanTimer);
					this.rescanTimer = null;
				}
				customThemeRegistry.clear();
			});
		}

		const scheduleRescan = (file: unknown): void => {
			if (!this.isThemeFile(file)) return;
			if (this.rescanTimer !== null) {
				window.clearTimeout(this.rescanTimer);
			}
			this.rescanTimer = window.setTimeout(() => {
				this.rescanTimer = null;
				void this.rescan();
			}, RESCAN_DEBOUNCE_MS);
		};
		this.plugin.registerEvent(this.app.vault.on('create', scheduleRescan));
		this.plugin.registerEvent(this.app.vault.on('modify', scheduleRescan));
		this.plugin.registerEvent(this.app.vault.on('delete', scheduleRescan));
		this.plugin.registerEvent(this.app.vault.on('rename', scheduleRescan));
	}

	private isThemeFile(file: unknown): boolean {
		if (!(file instanceof TFile) || file.extension !== 'json') return false;
		return file.path.startsWith(`${this.getFolderPath()}/`);
	}

	/** 重新扫描文件夹并替换 `<style>` 与注册表；不合法项只报错、不注入。 */
	async rescan(): Promise<void> {
		if (this.rescanRunning) return this.rescanRunning;
		this.rescanRunning = this.doRescan();
		try {
			await this.rescanRunning;
		} finally {
			this.rescanRunning = null;
		}
	}

	private async doRescan(): Promise<void> {
		this.ensureStyleEl();
		const folder = this.app.vault.getAbstractFileByPath(this.getFolderPath());
		const valid: RegisteredTheme[] = [];
		const errors: CustomThemeFileError[] = [];

		if (folder instanceof TFolder) {
			const jsonFiles = folder.children
				.filter((child): child is TFile => child instanceof TFile && child.extension === 'json')
				.sort((a, b) => a.name.localeCompare(b.name));
			for (const file of jsonFiles) {
				let raw: unknown;
				try {
					raw = JSON.parse(await this.app.vault.read(file));
				} catch (error) {
					errors.push({
						file: file.name,
						errors: [{ field: '$', message: `JSON 解析失败：${String(error)}` }],
					});
					continue;
				}
				const result = validateThemeManifest(raw, file.basename);
				if (!result.ok || !result.manifest) {
					errors.push({ file: file.name, errors: result.errors });
					continue;
				}
				valid.push({
					manifest: result.manifest,
					compiledCss: compileThemeCss(result.manifest),
					rawJson: await this.app.vault.read(file),
				});
			}
		}

		customThemeRegistry.replaceAll(valid);
		this.errors = errors;
		if (this.styleEl) {
			this.styleEl.textContent = compileAllThemes(valid.map((item) => item.manifest));
		}
		this.onThemesChanged?.();
	}

	private ensureStyleEl(): void {
		if (this.styleEl) return;
		const style = activeDocument.createElement('style');
		style.id = CUSTOM_THEME_STYLE_ID;
		activeDocument.head.appendChild(style);
		this.styleEl = style;
		this.plugin.register(() => style.remove());
	}

	getThemes(): CustomThemeManifest[] {
		return customThemeRegistry.list();
	}

	getErrors(): CustomThemeFileError[] {
		return [...this.errors];
	}

	getRawJson(id: string): string | null {
		return customThemeRegistry.get(id)?.rawJson ?? null;
	}

	getAgentSpec(): string {
		return CUSTOM_THEME_AGENT_SPEC;
	}

	/** 仅在文件夹缺失时创建（设置页「打开主题文件夹」与粘贴新建共用）。 */
	async ensureFolder(): Promise<string> {
		const folderPath = this.getFolderPath();
		if (!this.app.vault.getAbstractFileByPath(folderPath)) {
			await this.app.vault.createFolder(folderPath);
		}
		return folderPath;
	}

	/** 粘贴 JSON 新建：校验 → `app.vault.create` 落盘（唯一真值源）→ 重扫。 */
	async createTheme(json: string): Promise<CreateThemeResult> {
		let parsed: unknown;
		try {
			parsed = JSON.parse(json);
		} catch (error) {
			return {
				ok: false,
				errors: [{ field: '$', message: `JSON 解析失败：${String(error)}` }],
			};
		}
		const result = validateThemeManifest(parsed);
		if (!result.ok || !result.manifest) {
			return { ok: false, errors: result.errors };
		}
		const folderPath = await this.ensureFolder();
		const filePath = normalizePath(`${folderPath}/${result.manifest.id}.json`);
		if (this.app.vault.getAbstractFileByPath(filePath)) {
			return {
				ok: false,
				errors: [{ field: 'id', message: `主题文件已存在：${filePath}` }],
			};
		}
		await this.app.vault.create(filePath, json);
		await this.rescan();
		return { ok: true, id: result.manifest.id, errors: [] };
	}

	async exportTheme(id: string): Promise<string | null> {
		return this.getRawJson(id);
	}

	/** S9 静态自检：画布实底 / 勾选框规则 / 画布背景夺回（名称键由设置页做三语渲染）。 */
	selfCheck(id: string | null): ThemeSelfCheckResult {
		const entry = id ? customThemeRegistry.get(id) : null;
		if (!entry) {
			return {
				ok: false,
				items: [{ name: 'noTheme', ok: false, detail: '' }],
			};
		}
		const { manifest, compiledCss } = entry;
		const canvas = manifest.palette.light?.canvas ?? manifest.palette.dark?.canvas ?? '';
		const parsedCanvas = canvas ? parseColor(canvas) : null;
		const canvasOpaque =
			Boolean(parsedCanvas && parsedCanvas.a >= 0.999) ||
			Boolean(canvas && canvas.toLowerCase().includes('color-mix') && !canvas.toLowerCase().includes('transparent'));
		const checkboxSelector = `.ioto-task-view:not(.is-glass).${CUSTOM_THEME_CLASS_PREFIX}${manifest.id} .ioto-task-view__card-checkbox`;
		const canvasSelector = `.workspace-leaf-content .view-content:is(${THEME_ROOT_SELECTOR_LIST}).${CUSTOM_THEME_CLASS_PREFIX}${manifest.id}`;
		const items: ThemeSelfCheckItem[] = [
			{ name: 'canvasOpaque', ok: canvasOpaque, detail: canvas },
			{ name: 'checkboxRule', ok: compiledCss.includes(checkboxSelector), detail: checkboxSelector },
			{ name: 'canvasBackground', ok: compiledCss.includes(canvasSelector), detail: canvasSelector },
		];
		return { ok: items.every((item) => item.ok), items };
	}

	notify(message: string): void {
		new Notice(message);
	}
}
