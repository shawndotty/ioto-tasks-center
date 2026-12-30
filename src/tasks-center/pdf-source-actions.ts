/**
 * 核心 PDF 阅读器来源适配（[[Plan-20261230-100637]] S1）。
 *
 * - 同步读取 PDF 视图的选区文本（限定 `.pdf-viewer-container` 内）；
 * - 复用 `external-source-target.ts` 的目标解析与 `linked-task-actions.ts` 的写入内核；
 * - 暴露 2 条命令与 PDF 标签页 `⋯` 菜单 2 项（命令注册与菜单接线在 main.ts）。
 *
 * 不导入 `views/` 与 `web-source-actions.ts`；PDF DOM 形状在本模块内最小声明。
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

export type PdfSourceCommandId =
	| 'itc-create-task-from-pdf-selection'
	| 'itc-insert-entry-template-from-pdf-selection';

export const PDF_VIEW_TYPE = 'pdf';

interface PdfContainerLike {
	querySelector?: (selector: string) => unknown;
	ownerDocument?: Document | null;
	contains?: (node: unknown) => boolean;
}

export interface PdfViewLike {
	getViewType?: () => string;
	contentEl?: PdfContainerLike | null;
	containerEl?: { win?: Window | null } | null;
}

export interface PdfSourceActionContext {
	app: App;
	leaf?: WorkspaceLeaf | null;
	tasksRootPath: string;
	entryTemplateConfig: EntryTemplateConfig;
	extraWorkspaces?: readonly Workspace[];
}

export type PdfSelectionReadResult =
	| { status: 'ok'; text: string; page?: number }
	| { status: 'empty' }
	| { status: 'unavailable' };

// ---------------------------------------------------------------------------
// 视图识别
// ---------------------------------------------------------------------------

/** 从 leaf 读取 PDF 视图；非 pdf 或形状异常返回 null。 */
export function getPdfViewFromLeaf(
	leaf: WorkspaceLeaf | null | undefined,
): PdfViewLike | null {
	try {
		if (!leaf) {
			return null;
		}
		const view = (leaf as unknown as { view?: unknown }).view;
		if (!view || typeof view !== 'object') {
			return null;
		}
		const candidate = view as PdfViewLike;
		if (candidate.getViewType?.() !== PDF_VIEW_TYPE) {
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

/** 当前激活叶（主工作区优先，其次 popout 等附加工作区）为 pdf 时返回。 */
export function getActivePdfView(
	app: App,
	extraWorkspaces?: readonly Workspace[],
): { view: PdfViewLike; leaf: WorkspaceLeaf } | null {
	const mainLeaf = readWorkspaceActiveLeaf(app.workspace);
	const mainView = getPdfViewFromLeaf(mainLeaf);
	if (mainView && mainLeaf) {
		return { view: mainView, leaf: mainLeaf };
	}
	for (const workspace of extraWorkspaces ?? []) {
		const leaf = readWorkspaceActiveLeaf(workspace);
		const view = getPdfViewFromLeaf(leaf);
		if (view && leaf) {
			return { view, leaf };
		}
	}
	return null;
}

// ---------------------------------------------------------------------------
// 纯函数：选区读取（同步 DOM）
// ---------------------------------------------------------------------------

function readPdfSelectionPage(range: Range): number | undefined {
	try {
		const start: unknown = range.startContainer;
		if (!start || typeof start !== 'object') {
			return undefined;
		}
		const nodeLike = start as {
			nodeType?: number;
			parentElement?: unknown;
			closest?: (selector: string) => unknown;
			getAttribute?: (name: string) => string | null;
		};
		const element: unknown =
			nodeLike.nodeType === 1 ? nodeLike : nodeLike.parentElement;
		if (!element || typeof element !== 'object') {
			return undefined;
		}
		const elementLike = element as {
			closest?: (selector: string) => unknown;
		};
		const pageEl = elementLike.closest?.('.page');
		if (!pageEl || typeof pageEl !== 'object') {
			return undefined;
		}
		const raw = (
			pageEl as { getAttribute?: (name: string) => string | null }
		).getAttribute?.('data-page-number');
		if (typeof raw !== 'string') {
			return undefined;
		}
		const parsed = Number.parseInt(raw, 10);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** 同步读取 PDF 选区：限定在 `.pdf-viewer-container` 内，空白 / 不可读分别给出状态。 */
export function readPdfSelection(view: PdfViewLike): PdfSelectionReadResult {
	try {
		const queried = view.contentEl?.querySelector?.('.pdf-viewer-container');
		if (!queried || typeof queried !== 'object') {
			return { status: 'unavailable' };
		}
		const container = queried as PdfContainerLike;

		const win: Window | null =
			view.containerEl?.win ??
			container.ownerDocument?.defaultView ??
			null;
		if (!win || typeof win.getSelection !== 'function') {
			return { status: 'unavailable' };
		}

		const selection = win.getSelection();
		if (
			!selection ||
			selection.rangeCount === 0 ||
			selection.isCollapsed === true
		) {
			return { status: 'empty' };
		}

		const range = selection.getRangeAt(0);
		const ancestor: unknown = range.commonAncestorContainer;
		if (
			!(container === ancestor || container.contains?.(ancestor) === true)
		) {
			return { status: 'empty' };
		}

		const raw = selection
			.toString()
			.split(String.fromCharCode(0))
			.join('');
		const text = normalizeLinkedTaskSelection(raw);
		if (text.length === 0) {
			return { status: 'empty' };
		}

		const page = readPdfSelectionPage(range);
		return page !== undefined
			? { status: 'ok', text, page }
			: { status: 'ok', text };
	} catch {
		return { status: 'unavailable' };
	}
}

// ---------------------------------------------------------------------------
// 动作编排
// ---------------------------------------------------------------------------

/** 执行 PDF 来源动作：读取选区 → 解析目标 → 复用共享文本内核写入。 */
export async function runPdfSourceAction(
	commandId: PdfSourceCommandId,
	context: PdfSourceActionContext,
): Promise<void> {
	const active = getActivePdfView(context.app, context.extraWorkspaces);
	const view = getPdfViewFromLeaf(context.leaf) ?? active?.view ?? null;
	if (!view) {
		return;
	}

	const result = readPdfSelection(view);
	if (result.status === 'unavailable') {
		new Notice(t('notice.pdfSource.selectionUnavailable'));
		return;
	}
	if (result.status === 'empty') {
		new Notice(t('notice.pdfSource.noSelection'));
		return;
	}
	const text = result.text;

	const targetFile = await resolveExternalSourceTargetFile(context.app, {
		tasksRootPath: context.tasksRootPath,
		extraWorkspaces: context.extraWorkspaces,
		sourceLeaf: context.leaf ?? active?.leaf ?? null,
	});
	if (!targetFile) {
		return;
	}

	if (commandId === 'itc-create-task-from-pdf-selection') {
		await runCreateTaskFromLinkedText(context.app, targetFile, text);
		return;
	}
	await runInsertEntryTemplateFromLinkedText(
		context.app,
		targetFile,
		text,
		context.entryTemplateConfig,
	);
}

// ---------------------------------------------------------------------------
// 菜单项
// ---------------------------------------------------------------------------

/** 向 PDF 标签页 `⋯` 菜单追加 2 项（创建任务在前，条目模板在后）。 */
export function appendPdfSelectionMenuItems(
	menu: Menu,
	options: { onRun: (commandId: PdfSourceCommandId) => void },
): void {
	menu.addItem((item) =>
		item
			.setTitle(t('pdfSource.menu.createTaskFromSelection'))
			.setIcon('list-plus')
			.onClick(() => options.onRun('itc-create-task-from-pdf-selection')),
	);
	menu.addItem((item) =>
		item
			.setTitle(t('pdfSource.menu.useEntryTemplateFromSelection'))
			.setIcon('file-text')
			.onClick(() =>
				options.onRun(
					'itc-insert-entry-template-from-pdf-selection',
				),
			),
	);
}
