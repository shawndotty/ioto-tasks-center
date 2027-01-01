/**
 * Web viewer 来源适配（[[Plan-20261230-093510]] S2）。
 *
 * - 读取当前网页的网址 / 标题 / 选中内容（界面公开事实行为 + `<webview>`）；
 * - 复用 `external-source-target.ts` 的目标解析与 `linked-task-actions.ts` 的写入内核；
 * - 暴露 4 条命令与 Web viewer 标签页 `⋯` 菜单 4 项（命令注册与菜单接线在 main.ts）。
 *
 * 不导入 `views/` 与 `web-preview.ts`，`<webview>` 形状在本模块内最小声明。
 */

import { Notice, type App, type Menu, type Workspace, type WorkspaceLeaf } from 'obsidian';

import { t } from '../lang/helpter';
import { resolveExternalSourceTargetFile } from './external-source-target';
import { normalizeLinkedTaskSelection } from './linked-task';
import {
	runCreateTaskFromLinkedText,
	runInsertEntryTemplateFromLinkedText,
} from './linked-task-actions';
import type { EntryTemplateConfig } from './task-entry-template';

export type WebSourceCommandId =
	| 'itc-create-task-from-web-page'
	| 'itc-insert-entry-template-from-web-page'
	| 'itc-create-task-from-web-selection'
	| 'itc-insert-entry-template-from-web-selection';

export const WEB_VIEWER_VIEW_TYPE = 'webviewer';

interface WebviewElementLike {
	executeJavaScript?(code: string): Promise<unknown>;
}

interface WebElementContainerLike {
	querySelector?: (selector: string) => unknown;
	ownerDocument?: Document | null;
	contains?: (node: unknown) => boolean;
}

export interface WebSourceViewLike {
	getViewType?: () => string;
	url?: unknown;
	title?: unknown;
	mode?: unknown;
	contentEl?: WebElementContainerLike | null;
	webview?: unknown;
	getState?: () => unknown;
	getDisplayText?: () => string;
}

export interface WebSourceActionContext {
	app: App;
	leaf?: WorkspaceLeaf | null;
	tasksRootPath: string;
	entryTemplateConfig: EntryTemplateConfig;
	extraWorkspaces?: readonly Workspace[];
}

export type WebSelectionReadResult =
	| { status: 'ok'; text: string }
	| { status: 'empty' }
	| { status: 'unavailable' };

// ---------------------------------------------------------------------------
// 视图识别
// ---------------------------------------------------------------------------

/** 从 leaf 读取 Web viewer 视图；非 webviewer 或形状异常返回 null。 */
export function getWebViewerFromLeaf(
	leaf: WorkspaceLeaf | null | undefined,
): WebSourceViewLike | null {
	try {
		if (!leaf) {
			return null;
		}
		const view = (leaf as unknown as { view?: unknown }).view;
		if (!view || typeof view !== 'object') {
			return null;
		}
		const candidate = view as WebSourceViewLike;
		if (candidate.getViewType?.() !== WEB_VIEWER_VIEW_TYPE) {
			return null;
		}
		return candidate;
	} catch {
		return null;
	}
}

function readWorkspaceActiveLeaf(
	workspace: Workspace | null | undefined,
): WorkspaceLeaf | null {
	if (!workspace) {
		return null;
	}
	// activeLeaf 是核心事实行为，公开替代 API 不暴露「当前激活叶」。
	// eslint-disable-next-line @typescript-eslint/no-deprecated
	return workspace.activeLeaf ?? null;
}

/** 当前激活叶（主工作区优先，其次 popout 等附加工作区）为 webviewer 时返回。 */
export function getActiveWebViewer(
	app: App,
	extraWorkspaces?: readonly Workspace[],
): { view: WebSourceViewLike; leaf: WorkspaceLeaf } | null {
	const mainLeaf = readWorkspaceActiveLeaf(app.workspace);
	const mainView = getWebViewerFromLeaf(mainLeaf);
	if (mainView && mainLeaf) {
		return { view: mainView, leaf: mainLeaf };
	}
	for (const workspace of extraWorkspaces ?? []) {
		const leaf = readWorkspaceActiveLeaf(workspace);
		const view = getWebViewerFromLeaf(leaf);
		if (view && leaf) {
			return { view, leaf };
		}
	}
	return null;
}

// ---------------------------------------------------------------------------
// 纯函数：网址 / 标题 / 链接文本 / 选区
// ---------------------------------------------------------------------------

/** 读取有效 http(s) 网址（规范化 href）；error 模式 / 空白 / 非 http(s) 返回 null。 */
export function readWebPageUrl(view: WebSourceViewLike): string | null {
	try {
		if (view.mode === 'error') {
			return null;
		}
		let candidate: unknown = typeof view.url === 'string' ? view.url : undefined;
		if (candidate === undefined && typeof view.getState === 'function') {
			try {
				const state: unknown = view.getState();
				if (
					state &&
					typeof state === 'object' &&
					typeof (state as { url?: unknown }).url === 'string'
				) {
					candidate = (state as { url: string }).url;
				}
			} catch {
				return null;
			}
		}
		if (typeof candidate !== 'string') {
			return null;
		}
		const trimmed = candidate.trim();
		if (trimmed.length === 0 || trimmed === 'about:blank') {
			return null;
		}
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return null;
		}
		return parsed.href;
	} catch {
		return null;
	}
}

/** 读取页面标题：`title` 优先，其次 `getDisplayText()`；压缩空白，异常返回空串。 */
export function readWebPageTitle(view: WebSourceViewLike): string {
	try {
		let raw: unknown = view.title;
		if (typeof raw !== 'string' || raw.trim().length === 0) {
			raw =
				typeof view.getDisplayText === 'function'
					? view.getDisplayText()
					: '';
		}
		if (typeof raw !== 'string') {
			return '';
		}
		return raw.replace(/\s+/g, ' ').trim();
	} catch {
		return '';
	}
}

function escapeMarkdownLinkLabel(text: string): string {
	return text
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/\\/g, '\\\\')
		.replace(/\[/g, '\\[')
		.replace(/\]/g, '\\]');
}

/** 构造 `[标题](URL)`：标题转义 / 空标题回落 URL；URL 含括号或空白等时用 `<URL>`。 */
export function buildWebPageLinkText(url: string, title: string): string {
	const label =
		escapeMarkdownLinkLabel(title) || escapeMarkdownLinkLabel(url);
	const target = /[()\s<>]/.test(url)
		? `<${url.replace(/</g, '%3C').replace(/>/g, '%3E')}>`
		: url;
	return `[${label}](${target})`;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	let timer: number | undefined;
	try {
		return Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = window.setTimeout(() => {
					reject(new Error('Web selection read timed out'));
				}, ms);
			}),
		]).finally(() => {
			if (timer !== undefined) {
				window.clearTimeout(timer);
			}
		});
	} catch (error: unknown) {
		if (timer !== undefined) {
			window.clearTimeout(timer);
		}
		throw error;
	}
}

function resolveWebviewElement(
	view: WebSourceViewLike,
): WebviewElementLike | null {
	const queried = view.contentEl?.querySelector?.('webview');
	if (queried && typeof queried === 'object') {
		return queried;
	}
	const fallback = view.webview;
	if (fallback && typeof fallback === 'object') {
		return fallback;
	}
	return null;
}

function resolveReaderContainer(view: WebSourceViewLike): WebElementContainerLike | null {
	const reader = view.contentEl?.querySelector?.('.reader-mode-content');
	if (reader && typeof reader === 'object') {
		return reader;
	}
	return view.contentEl ?? null;
}

function readReaderModeSelection(
	view: WebSourceViewLike,
): WebSelectionReadResult {
	const container = resolveReaderContainer(view);
	if (!container) {
		return { status: 'unavailable' };
	}
	const doc = container.ownerDocument ?? view.contentEl?.ownerDocument ?? null;
	if (!doc || typeof doc.getSelection !== 'function') {
		return { status: 'unavailable' };
	}
	const selection = doc.getSelection();
	if (!selection || selection.rangeCount === 0) {
		return { status: 'empty' };
	}
	const range = selection.getRangeAt(0);
	const ancestor: unknown = range.commonAncestorContainer;
	if (!(container.contains?.(ancestor) === true || ancestor === container)) {
		return { status: 'empty' };
	}
	const text = normalizeLinkedTaskSelection(selection.toString());
	return text.length > 0 ? { status: 'ok', text } : { status: 'empty' };
}

/** 读取网页选中内容：Web 模式走 `<webview>`，阅读模式走宿主 DOM（限定在阅读容器内）。 */
export async function readWebSelection(
	view: WebSourceViewLike,
): Promise<WebSelectionReadResult> {
	try {
		if (view.mode === 'reader') {
			return readReaderModeSelection(view);
		}
		const webview = resolveWebviewElement(view);
		if (webview) {
			if (typeof webview.executeJavaScript !== 'function') {
				return { status: 'unavailable' };
			}
			const raw: unknown = await withTimeout(
				webview.executeJavaScript('window.getSelection().toString()'),
				2000,
			);
			if (typeof raw !== 'string') {
				return { status: 'unavailable' };
			}
			const text = normalizeLinkedTaskSelection(raw);
			return text.length > 0 ? { status: 'ok', text } : { status: 'empty' };
		}
		if (view.mode === undefined) {
			return readReaderModeSelection(view);
		}
		return { status: 'unavailable' };
	} catch {
		return { status: 'unavailable' };
	}
}

// ---------------------------------------------------------------------------
// 动作编排
// ---------------------------------------------------------------------------

function isWebPageCommand(commandId: WebSourceCommandId): boolean {
	return (
		commandId === 'itc-create-task-from-web-page' ||
		commandId === 'itc-insert-entry-template-from-web-page'
	);
}

function isCreateTaskCommand(commandId: WebSourceCommandId): boolean {
	return (
		commandId === 'itc-create-task-from-web-page' ||
		commandId === 'itc-create-task-from-web-selection'
	);
}

/** 执行网页来源动作：读取来源 → 解析目标 → 复用共享文本内核写入。 */
export async function runWebSourceAction(
	commandId: WebSourceCommandId,
	context: WebSourceActionContext,
): Promise<void> {
	const active = getActiveWebViewer(context.app, context.extraWorkspaces);
	const view =
		getWebViewerFromLeaf(context.leaf) ?? active?.view ?? null;
	if (!view) {
		return;
	}

	let text: string;
	if (isWebPageCommand(commandId)) {
		const url = readWebPageUrl(view);
		if (url === null) {
			new Notice(t('notice.webSource.noPageUrl'));
			return;
		}
		text = buildWebPageLinkText(url, readWebPageTitle(view));
	} else {
		const result = await readWebSelection(view);
		if (result.status === 'unavailable') {
			new Notice(t('notice.webSource.selectionUnavailable'));
			return;
		}
		if (result.status === 'empty') {
			new Notice(t('notice.webSource.noSelection'));
			return;
		}
		text = result.text;
	}

	const targetFile = await resolveExternalSourceTargetFile(context.app, {
		tasksRootPath: context.tasksRootPath,
		extraWorkspaces: context.extraWorkspaces,
		sourceLeaf: context.leaf ?? active?.leaf ?? null,
	});
	if (!targetFile) {
		return;
	}

	const writeOptions = { extraWorkspaces: context.extraWorkspaces };
	if (isCreateTaskCommand(commandId)) {
		await runCreateTaskFromLinkedText(
			context.app,
			targetFile,
			text,
			writeOptions,
		);
		return;
	}
	await runInsertEntryTemplateFromLinkedText(
		context.app,
		targetFile,
		text,
		context.entryTemplateConfig,
		writeOptions,
	);
}

// ---------------------------------------------------------------------------
// 菜单项
// ---------------------------------------------------------------------------

/** 向 Web viewer 标签页 `⋯` 菜单追加 4 项（页面两项在前，选区两项在后）。 */
export function appendWebSourceMenuItems(
	menu: Menu,
	options: { onRun: (commandId: WebSourceCommandId) => void },
): void {
	menu.addItem((item) =>
		item
			.setTitle(t('webSource.menu.createTaskFromPage'))
			.setIcon('list-plus')
			.onClick(() => options.onRun('itc-create-task-from-web-page')),
	);
	menu.addItem((item) =>
		item
			.setTitle(t('webSource.menu.useEntryTemplateFromPage'))
			.setIcon('file-text')
			.onClick(() =>
				options.onRun('itc-insert-entry-template-from-web-page'),
			),
	);
	menu.addItem((item) =>
		item
			.setTitle(t('webSource.menu.createTaskFromSelection'))
			.setIcon('list-plus')
			.onClick(() => options.onRun('itc-create-task-from-web-selection')),
	);
	menu.addItem((item) =>
		item
			.setTitle(t('webSource.menu.useEntryTemplateFromPageSelection'))
			.setIcon('file-text')
			.onClick(() =>
				options.onRun(
					'itc-insert-entry-template-from-web-selection',
				),
			),
	);
}
