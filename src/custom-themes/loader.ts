/**
 * 自定义主题加载器：唯一允许 `import 'obsidian'` 的 custom-themes 模块。
 *
 * 职责：vault 主题文件夹扫描、去抖事件热更新、`<style>` 注入与卸载清理、
 * 粘贴新建 / 导出 / 自检。见 [[Plan-20261229-194827]] S4/S9 与
 * [[Plan-20261229-203621]] S1/S3/S4。
 */

import { normalizePath, Notice, TFile, TFolder, type App, type Plugin } from 'obsidian';
import { compileAllThemes, compileThemeCss, THEME_ROOT_SELECTOR_LIST } from './compiler';
import { buildAgentSpec, type AgentSpecOptions } from './agent-spec';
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

export interface CustomThemeFileWarning {
	file: string;
	warnings: ThemeValidationError[];
}

export interface CreateThemeResult {
	ok: boolean;
	id?: string;
	errors: ThemeValidationError[];
	warnings?: ThemeValidationError[];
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
const COLOR_MIX_RE = /^color-mix\(/i;
const VAR_RE = /^var\(--[a-z0-9-]+\)$/i;

/** 画布声明是否不透明：可解析字面色看 alpha；color-mix 只要不混入 transparent 即视为不透明；其余一律失败。 */
function isOpaqueCanvasDeclaration(value: string | undefined): boolean {
	if (typeof value !== 'string') return false;
	const text = value.trim();
	if (!text) return false;
	if (VAR_RE.test(text)) return false;
	const parsed = parseColor(text);
	if (parsed) return parsed.a >= 0.999;
	if (COLOR_MIX_RE.test(text)) {
		return !/\btransparent\b/i.test(text);
	}
	return false;
}

export class CustomThemeLoader {
	private onThemesChanged: (() => void) | null = null;
	private settingsUiListener: (() => void) | null = null;
	private styleEl: HTMLStyleElement | null = null;
	private errors: CustomThemeFileError[] = [];
	private warnings: CustomThemeFileWarning[] = [];
	private rescanTimer: number | null = null;
	private rescanRunning: Promise<void> | null = null;
	private rescanQueued = false;
	/** 就绪前忽略文件事件（启动期 vault 尚未加载，避免预就绪扫描风暴）。 */
	private ready = false;

	constructor(
		private readonly app: App,
		private readonly plugin: Plugin,
		private readonly getFolder: () => string = () => DEFAULT_CUSTOM_THEMES_FOLDER,
	) {}

	setOnThemesChanged(callback: (() => void) | null): void {
		this.onThemesChanged = callback;
	}

	/** 设置页管理区局部重绘回调；设置页关闭时传 null 解除。 */
	setSettingsUiListener(listener: (() => void) | null): void {
		this.settingsUiListener = listener;
	}

	/** 主题扫描就绪开关：由 main 在 onLayoutReady 首扫时打开。 */
	setReady(ready: boolean): void {
		this.ready = ready;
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
				if (this.styleEl === style) this.styleEl = null;
				if (this.rescanTimer !== null) {
					window.clearTimeout(this.rescanTimer);
					this.rescanTimer = null;
				}
				this.errors = [];
				this.warnings = [];
				customThemeRegistry.clear();
			});
		}

		const scheduleRescan = (file: unknown, oldPath?: string): void => {
			if (!this.isThemeFile(file, oldPath)) return;
			if (!this.ready) return;
			if (this.rescanTimer !== null) {
				window.clearTimeout(this.rescanTimer);
			}
			this.rescanTimer = window.setTimeout(() => {
				this.rescanTimer = null;
				void this.rescan();
			}, RESCAN_DEBOUNCE_MS);
		};
		this.plugin.registerEvent(this.app.vault.on('create', (file) => scheduleRescan(file)));
		this.plugin.registerEvent(this.app.vault.on('modify', (file) => scheduleRescan(file)));
		this.plugin.registerEvent(this.app.vault.on('delete', (file) => scheduleRescan(file)));
		this.plugin.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => scheduleRescan(file, oldPath)),
		);
	}

	private isThemePath(path: string): boolean {
		const folder = this.getFolderPath();
		// 主题文件夹本身，或主题文件夹的祖先（整棵子树被删/改名）
		if (path === folder || folder.startsWith(`${path}/`)) return true;
		return path.startsWith(`${folder}/`);
	}

	private isThemeFile(file: unknown, oldPath?: string): boolean {
		if (file instanceof TFolder) return this.isThemePath(file.path);
		if (
			file instanceof TFile &&
			file.extension === 'json' &&
			file.path.startsWith(`${this.getFolderPath()}/`)
		) {
			return true;
		}
		if (typeof oldPath === 'string') {
			if (oldPath === this.getFolderPath() || this.getFolderPath().startsWith(`${oldPath}/`)) {
				return true;
			}
			if (oldPath.endsWith('.json') && oldPath.startsWith(`${this.getFolderPath()}/`)) {
				return true;
			}
		}
		return false;
	}

	/** 重新扫描文件夹并替换 `<style>` 与注册表；不合法项只报错、不注入。并发调用会补扫一次。 */
	async rescan(): Promise<void> {
		if (this.rescanRunning) {
			this.rescanQueued = true;
			return this.rescanRunning;
		}
		this.rescanRunning = (async () => {
			do {
				this.rescanQueued = false;
				await this.doRescan();
			} while (this.rescanQueued);
		})();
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
		const warnings: CustomThemeFileWarning[] = [];

		if (folder instanceof TFolder) {
			const jsonFiles = folder.children
				.filter((child): child is TFile => child instanceof TFile && child.extension === 'json')
				.sort((a, b) => a.name.localeCompare(b.name));
			for (const file of jsonFiles) {
				let raw: unknown;
				let rawJson = '';
				try {
					rawJson = await this.app.vault.read(file);
					raw = JSON.parse(rawJson);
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
				if (result.warnings.length > 0) {
					warnings.push({ file: file.name, warnings: result.warnings });
				}
				valid.push({
					manifest: result.manifest,
					compiledCss: compileThemeCss(result.manifest),
					rawJson,
				});
			}
		}

		customThemeRegistry.replaceAll(valid);
		this.errors = errors;
		this.warnings = warnings;
		if (this.styleEl) {
			this.styleEl.textContent = compileAllThemes(valid.map((item) => item.manifest));
		}
		this.onThemesChanged?.();
		this.settingsUiListener?.();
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

	getWarnings(): CustomThemeFileWarning[] {
		return [...this.warnings];
	}

	getRawJson(id: string): string | null {
		return customThemeRegistry.get(id)?.rawJson ?? null;
	}

	getAgentSpec(options: AgentSpecOptions = {}): string {
		return buildAgentSpec(options);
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
			return { ok: false, errors: result.errors, warnings: result.warnings };
		}
		try {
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
			return { ok: true, id: result.manifest.id, errors: [], warnings: result.warnings };
		} catch (error) {
			return {
				ok: false,
				errors: [{ field: '$', message: `写入主题文件失败：${String(error)}` }],
			};
		}
	}

	async exportTheme(id: string): Promise<string | null> {
		return this.getRawJson(id);
	}

	/**
	 * S9 静态声明自检：画布实底（按 mode 查单/双色板）/ 勾选框规则 / 画布背景夺回。
	 * 后两项读实际注入的 `<style id="...">` 文本；有已开视图时附上 getComputedStyle 证据。
	 */
	selfCheck(id: string | null): ThemeSelfCheckResult {
		const entry = id ? customThemeRegistry.get(id) : null;
		if (!entry) {
			return {
				ok: false,
				items: [{ name: 'noTheme', ok: false, detail: '' }],
			};
		}
		const { manifest } = entry;
		const requiredModes: Array<'light' | 'dark'> =
			manifest.mode === 'auto' ? ['light', 'dark'] : [manifest.mode];
		const canvasDetails: string[] = [];
		let canvasOpaque = true;
		for (const mode of requiredModes) {
			const value = manifest.palette[mode]?.canvas;
			const ok = isOpaqueCanvasDeclaration(value);
			if (!ok) canvasOpaque = false;
			canvasDetails.push(`${mode}: ${ok ? value ?? '' : `${value ?? 'missing'} (not opaque)`}`);
		}

		const doc =
			typeof activeDocument !== 'undefined' ? activeDocument : null;
		const styleEl = (doc?.getElementById(CUSTOM_THEME_STYLE_ID) ??
			null) as HTMLStyleElement | null;
		const injectedCss = styleEl?.textContent ?? '';
		const styleReady = Boolean(styleEl && injectedCss.length > 0);
		const styleEvidence = styleEl
			? `style#${CUSTOM_THEME_STYLE_ID} length ${injectedCss.length}`
			: `style#${CUSTOM_THEME_STYLE_ID} missing`;

		const computedNotes: string[] = [];
		const rootEl = doc?.querySelector(
			`.ioto-task-view.is-ctc-${manifest.id}, .ioto-pq-view.is-ctc-${manifest.id}, .ioto-pt-view.is-ctc-${manifest.id}, .ioto-tasks-center-view.is-ctc-${manifest.id}`,
		);
		if (rootEl && typeof getComputedStyle === 'function') {
			try {
				const rootStyle = getComputedStyle(rootEl);
				computedNotes.push(`computed background-color: ${rootStyle.backgroundColor}`);
				const checkbox = rootEl.querySelector<HTMLElement>(
					'.ioto-task-view__card-checkbox',
				);
				if (checkbox) {
					const cbStyle = getComputedStyle(checkbox);
					computedNotes.push(
						`checkbox border: ${cbStyle.border}; width: ${cbStyle.width}`,
					);
				}
			} catch {
				// 计算值只是附加证据，失败不影响硬判据。
			}
		}

		const checkboxSelector = `.ioto-task-view:not(.is-glass).${CUSTOM_THEME_CLASS_PREFIX}${manifest.id} .ioto-task-view__card-checkbox`;
		const canvasSelector = `.workspace-leaf-content .view-content:is(${THEME_ROOT_SELECTOR_LIST}).${CUSTOM_THEME_CLASS_PREFIX}${manifest.id}`;
		const checkboxOk = styleReady && injectedCss.includes(checkboxSelector);
		const canvasBgOk = styleReady && injectedCss.includes(canvasSelector);
		const ruleDetail = (selector: string): string =>
			[selector, styleEvidence, ...computedNotes].join('; ');

		const items: ThemeSelfCheckItem[] = [
			{ name: 'canvasOpaque', ok: canvasOpaque, detail: canvasDetails.join('; ') },
			{
				name: 'checkboxRule',
				ok: checkboxOk,
				detail: ruleDetail(checkboxSelector),
			},
			{
				name: 'canvasBackground',
				ok: canvasBgOk,
				detail: ruleDetail(canvasSelector),
			},
		];
		return { ok: items.every((item) => item.ok), items };
	}

	notify(message: string): void {
		new Notice(message);
	}
}
