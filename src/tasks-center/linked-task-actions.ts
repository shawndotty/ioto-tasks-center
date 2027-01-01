/**
 * 非任务笔记 ↔ 任务文件绑定的副作用适配层（[[Plan-20261217-213823]] §4.1 / §4.4）。
 *
 * - 绑定 / 解绑只写当前打开的源笔记 frontmatter，走 `processFrontMatter`（活编辑器安全）。
 * - 写入目标任务文件走 `vault.process`，在回调内基于最新内容计算落点（共享纯函数）。
 * - 读取绑定经 `metadataCache.frontmatterLinks` + `getFirstLinkpathDest` 校验；
 *   失效绑定视为未绑定、不自动清属性。
 */

import {
	MarkdownView,
	Notice,
	TFile,
	type App,
	type Workspace,
} from 'obsidian';

import { t } from '../lang/helpter';
import { ConfirmModal } from '../ui/confirmModal';
import {
	EntryTemplateSelectModal,
	EntryTemplateVariablesModal,
} from '../ui/entryTemplateModals';
import { TaskPickerModal } from '../ui/taskPickerModal';
import { dispatchEntryTemplateCommandsFromApp } from '../views/ioto-task/task-entry-template-commands';
import {
	LINKED_TASK_PROPERTY,
	buildLinkedTaskPropertyValue,
	normalizeLinkedTaskSelection,
	parseLinkedTaskPropertyValue,
} from './linked-task';
import {
	collectOpenTaskViewFiles,
	orderTaskCandidates,
} from './open-task-views';
import {
	collectLinkedEntryTemplates,
	resolveLinkedTemplateValues,
} from './linked-task-template';
import { isTaskNoteFile, isTaskSwitchTargetFile } from './task-note-menu';
import {
	applyTaskInsertion,
	computeTaskBlockInsertion,
	type TaskInsertionPlan,
} from './task-insertion';
import { extractListPropertyValuesFromContent } from './task-creation';
import {
	buildEntryTemplateLines,
	renderEntryTemplate,
	type EntryTemplateConfig,
} from './task-entry-template';
import { buildTopLevelTaskLine } from './note-task-line';
import { armOpenTaskViewsForExternalSectionZoom } from './external-section-zoom-preserve';
import { armOpenTaskViewsForExternalTaskSelection } from './external-task-selection';

export type LinkedTaskResolution =
	| { status: 'ok'; file: TFile }
	| { status: 'unbound' }
	| { status: 'invalid'; raw?: string };

export type LinkedTaskCommandId =
	| 'itc-bind-linked-task'
	| 'itc-unbind-linked-task'
	| 'itc-create-task-from-linked-selection'
	| 'itc-insert-entry-template-from-linked-selection';

export interface LinkedTaskCommandContext {
	app: App;
	sourceFile: TFile;
	selection: string;
	tasksRootPath: string;
	entryTemplateConfig: EntryTemplateConfig;
	extraWorkspaces?: readonly Workspace[];
}

export interface LinkedTargetResolution {
	file: TFile;
	/** 自动绑定尚未落盘时的提交回调；已绑定 / 手动选择为 null。 */
	commitBind: (() => Promise<void>) | null;
}

export interface LinkedTextWriteOptions {
	/** 真正写任务前执行（用于延迟提交自动绑定）。 */
	beforeWrite?: () => Promise<void>;
	/** popout 等主工作区之外的工作区（用于外部写盘保留聚焦态）。 */
	extraWorkspaces?: readonly Workspace[];
}

/** 当前文件能否作为「非任务笔记」绑定源：md 且不在任务根下。 */
export function canBindLinkedTaskFile(
	file: TFile | null,
	tasksRootPath: string,
): file is TFile {
	return (
		file instanceof TFile &&
		file.extension === 'md' &&
		!isTaskNoteFile(file, tasksRootPath)
	);
}

/** 解析源笔记当前的绑定状态；失效绑定视为 invalid（不自动清属性）。 */
export function resolveLinkedTask(
	app: App,
	sourceFile: TFile,
	tasksRootPath: string,
): LinkedTaskResolution {
	const links =
		app.metadataCache.getFileCache(sourceFile)?.frontmatterLinks ?? [];
	const entry = links.find((link) => link.key === LINKED_TASK_PROPERTY);
	if (!entry) {
		return { status: 'unbound' };
	}

	let linkpath = parseLinkedTaskPropertyValue(entry.original);
	if (!linkpath && entry.link) {
		linkpath = parseLinkedTaskPropertyValue(`[[${entry.link}]]`);
	}
	if (!linkpath) {
		return { status: 'invalid', raw: entry.original ?? entry.link };
	}

	const dest = app.metadataCache.getFirstLinkpathDest(
		linkpath,
		sourceFile.path,
	);
	if (!dest || !isTaskSwitchTargetFile(dest, tasksRootPath)) {
		return { status: 'invalid', raw: entry.original ?? entry.link };
	}
	return { status: 'ok', file: dest };
}

/** 把源笔记绑定到目标任务文件（覆盖写入 `ioto-linked-task` 属性）。 */
export async function bindSourceNoteToTask(
	app: App,
	sourceFile: TFile,
	targetFile: TFile,
): Promise<void> {
	const linktext = app.metadataCache.fileToLinktext(
		targetFile,
		sourceFile.path,
		true,
	);
	const value = buildLinkedTaskPropertyValue(linktext);
	if (!value) {
		return;
	}
	await app.fileManager.processFrontMatter(
		sourceFile,
		(frontmatter: Record<string, unknown>) => {
			frontmatter[LINKED_TASK_PROPERTY] = value;
		},
	);
}

/** 删除源笔记的绑定属性。 */
export async function unbindSourceNote(
	app: App,
	sourceFile: TFile,
): Promise<void> {
	await app.fileManager.processFrontMatter(
		sourceFile,
		(frontmatter: Record<string, unknown>) => {
			delete frontmatter[LINKED_TASK_PROPERTY];
		},
	);
}

/** 从编辑器读取并规范化当前选区（空串 = 无选区）。 */
export function extractActiveSelection(editor: {
	getSelection(): string;
}): string {
	return normalizeLinkedTaskSelection(editor.getSelection());
}

/** 选区命令（R3 / R4）门控：活动文件是 md 且不是任务笔记。 */
export function canRunLinkedSelectionCommand(
	file: TFile | null,
	tasksRootPath: string,
): file is TFile {
	return canBindLinkedTaskFile(file, tasksRootPath);
}

/** 解除绑定命令门控：非任务笔记且当前解析出有效绑定。 */
export function canUnbindLinkedTask(
	app: App,
	file: TFile | null,
	tasksRootPath: string,
): file is TFile {
	if (!canBindLinkedTaskFile(file, tasksRootPath)) {
		return false;
	}
	return resolveLinkedTask(app, file, tasksRootPath).status === 'ok';
}

/** 打开任务文件选择器，返回选中的任务文件（取消返回 null）。 */
export function pickTaskFile(
	app: App,
	files: readonly TFile[],
	options?: { openPaths?: ReadonlySet<string> },
): Promise<TFile | null> {
	return new Promise((resolve) => {
		let picked: TFile | null = null;
		const modal = new TaskPickerModal(app, {
			files,
			placeholder: t('modal.linkedTaskPicker.placeholder'),
			openPaths: options?.openPaths,
			onChoose: (file) => {
				picked = file;
			},
			onClosed: () => {
				// 核心 FuzzySuggestModal 先 close() 再 onChooseItem()：
				// 延到微任务，让同步的 onChooseItem 先写好 picked；取消路径仍得到 null。
				queueMicrotask(() => resolve(picked));
			},
		});
		modal.open();
	});
}

/** 绑定流程：无绑定直接写；相同目标不重复写盘；不同目标需二次确认覆盖。 */
export async function runBindLinkedTaskCommand(
	app: App,
	sourceFile: TFile,
	tasksRootPath: string,
	options?: { extraWorkspaces?: readonly Workspace[] },
): Promise<void> {
	const candidates = app.vault
		.getMarkdownFiles()
		.filter((file) => isTaskSwitchTargetFile(file, tasksRootPath));
	if (candidates.length === 0) {
		new Notice(t('notice.linkedTask.noTaskFile'));
		return;
	}

	const openFiles = collectOpenTaskViewFiles(app, {
		tasksRootPath,
		sourcePath: sourceFile.path,
		extraWorkspaces: options?.extraWorkspaces,
	});
	const openPaths = new Set(openFiles.map((file) => file.path));
	const ordered =
		openFiles.length > 0
			? orderTaskCandidates(
					candidates,
					openFiles.map((file) => file.path),
				)
			: candidates;

	const picked = await pickTaskFile(
		app,
		ordered,
		openPaths.size > 0 ? { openPaths } : undefined,
	);
	if (!picked) {
		return;
	}

	const current = resolveLinkedTask(app, sourceFile, tasksRootPath);
	if (current.status === 'ok') {
		if (current.file.path === picked.path) {
			new Notice(t('notice.linkedTask.alreadyBound', [picked.basename]));
			return;
		}
		const confirmed = await new ConfirmModal(
			app,
			t('modal.linkedTaskOverwrite.title'),
			{
				descriptionText: t('modal.linkedTaskOverwrite.desc', [
					current.file.basename,
					picked.basename,
				]),
				confirmButtonText: t('modal.confirm'),
				cancelButtonText: t('modal.cancel'),
			},
		).openAndConfirm();
		if (!confirmed) {
			return;
		}
	}

	await bindSourceNoteToTask(app, sourceFile, picked);
	new Notice(t('notice.linkedTask.bound', [picked.basename]));
}

/** 解除绑定流程：删除属性并提示。 */
export async function runUnbindLinkedTaskCommand(
	app: App,
	sourceFile: TFile,
	tasksRootPath: string,
): Promise<void> {
	const current = resolveLinkedTask(app, sourceFile, tasksRootPath);
	if (current.status !== 'ok') {
		new Notice(t('notice.linkedTask.invalidBinding'));
		return;
	}
	await unbindSourceNote(app, sourceFile);
	new Notice(t('notice.linkedTask.unbound'));
}

/**
 * 若目标任务同时开在 MarkdownView 且有未落盘内容，先触发其保存（公开 API）。
 * 失败静默跳过（按计划作为已知边界）。
 */
async function flushDirtyOpenMarkdownViews(
	app: App,
	targetFile: TFile,
): Promise<void> {
	const views: MarkdownView[] = [];
	app.workspace.iterateAllLeaves((leaf) => {
		if (leaf.view instanceof MarkdownView) {
			views.push(leaf.view);
		}
	});
	for (const view of views) {
		if (view.file?.path !== targetFile.path) {
			continue;
		}
		try {
			const diskContent = await app.vault.read(targetFile);
			if (view.getViewData() !== diskContent) {
				await view.save();
			}
		} catch {
			// 最佳努力：保存不可用时继续写入
		}
	}
}

/** 把新行按共享落点写入目标任务文件，返回最终落点方案（含 fail-open 标题）。 */
async function insertTaskLinesIntoFile(
	app: App,
	targetFile: TFile,
	newLines: readonly string[],
	extraWorkspaces?: readonly Workspace[],
): Promise<TaskInsertionPlan> {
	await flushDirtyOpenMarkdownViews(app, targetFile);
	let plan: TaskInsertionPlan | null = null;
	await app.vault.process(targetFile, (content) => {
		const computed = computeTaskBlockInsertion(content, newLines, {
			tasksSectionTitle: t('view.iotoTaskView.tasksSectionTitle'),
		});
		plan = computed;
		const nextContent = applyTaskInsertion(content, computed);
		// 必须在回调内、写盘完成 / `modify` 重载之前打标记（核心 onModify 异步读盘）。
		armOpenTaskViewsForExternalSectionZoom(app, {
			path: targetFile.path,
			preWriteContent: content,
			nextContent,
			plan: computed,
			extraWorkspaces,
		});
		// 同一写盘窗口内交接「写后选中新任务」意图（[[Research-20270101-224118]]）：
		// 必须在回调内、`modify` 重载之前，视图 `setViewData` 才消费得到。
		armOpenTaskViewsForExternalTaskSelection(app, {
			path: targetFile.path,
			preWriteContent: content,
			nextContent,
			plan: computed,
			extraWorkspaces,
		});
		return nextContent;
	});
	if (!plan) {
		throw new Error('Task insertion plan was not computed');
	}
	return plan;
}

function notifyPrimaryMissing(plan: TaskInsertionPlan): void {
	if (plan.primaryMissingTitle !== undefined) {
		new Notice(
			t('notice.iotoTaskView.primarySectionMissing', [
				plan.primaryMissingTitle,
			]),
		);
	}
}

/**
 * 共享文本内核：把已规范化文本作为顶层任务写入目标任务文件。
 * 选区 / 标题链接 / Block 链接三个来源共用同一落盘与 Notice 口径。
 */
export async function runCreateTaskFromLinkedText(
	app: App,
	targetFile: TFile,
	text: string,
	options?: LinkedTextWriteOptions,
): Promise<void> {
	const input = text.trim();
	if (input.length === 0) {
		return;
	}

	await options?.beforeWrite?.();
	const newLines = [buildTopLevelTaskLine('- ', input)];
	const plan = await insertTaskLinesIntoFile(
		app,
		targetFile,
		newLines,
		options?.extraWorkspaces,
	);
	notifyPrimaryMissing(plan);
	new Notice(t('notice.linkedTask.taskCreated', [targetFile.basename]));
}

/**
 * 共享文本内核：把已规范化文本作为条目模板变量注入并写入目标任务文件。
 * 选区 / 标题链接 / Block 链接三个来源共用同一模板筛选与动作派发口径。
 */
export async function runInsertEntryTemplateFromLinkedText(
	app: App,
	targetFile: TFile,
	text: string,
	entryTemplateConfig: EntryTemplateConfig,
	options?: LinkedTextWriteOptions,
): Promise<void> {
	const input = text.trim();
	if (input.length === 0) {
		return;
	}

	if (
		!entryTemplateConfig.enabled ||
		entryTemplateConfig.templates.length === 0
	) {
		new Notice(t('notice.entryTemplate.notConfigured'));
		return;
	}

	const targetContent = await app.vault.read(targetFile);
	const targetProject =
		extractListPropertyValuesFromContent(targetContent, 'Project')[0] ?? '';
	const targetSubject =
		extractListPropertyValuesFromContent(targetContent, 'Subject')[0] ?? '';

	const candidates = collectLinkedEntryTemplates(
		entryTemplateConfig,
		targetProject,
	);
	if (candidates.length === 0) {
		new Notice(t('notice.linkedTask.noEntryTemplate'));
		return;
	}

	let candidate = candidates[0];
	if (!candidate) {
		return;
	}
	if (candidates.length > 1) {
		const selected = await new EntryTemplateSelectModal(
			app,
			candidates.map((item) => item.template),
			targetProject,
		).openAndGetValue();
		if (!selected) {
			return;
		}
		const matched = candidates.find(
			(item) => item.template.id === selected.id,
		);
		if (!matched) {
			return;
		}
		candidate = matched;
	}

	const resolution = resolveLinkedTemplateValues(candidate, input);
	let values: Record<string, string>;
	if (resolution.mode === 'auto') {
		values = resolution.values;
	} else {
		const collected = await new EntryTemplateVariablesModal(
			app,
			resolution.variables,
		).openAndGetValue();
		if (!collected) {
			return;
		}
		values = collected;
	}

	const rendered = renderEntryTemplate(candidate.cleanedContent, values, {
		now: new Date(),
		project: targetProject,
		subject: targetSubject,
	});
	const built = buildEntryTemplateLines(rendered, {
		line: '- [ ] ',
		indentLevel: 0,
		listMarker: '- ',
	});
	if (built.lines.length === 0) {
		return;
	}

	await options?.beforeWrite?.();
	const plan = await insertTaskLinesIntoFile(
		app,
		targetFile,
		built.lines,
		options?.extraWorkspaces,
	);
	notifyPrimaryMissing(plan);
	new Notice(t('notice.linkedTask.entryCreated', [targetFile.basename]));
	if (candidate.commands.length > 0) {
		void dispatchEntryTemplateCommandsFromApp(
			app,
			candidate.template.name,
			candidate.commands,
		);
	}
}

/**
 * 解析并必要时建立绑定，返回目标任务文件与延迟提交回调。
 * - 失效绑定：提示重新绑定，返回 null；
 * - 未绑定 + 恰好 1 个打开的任务视图：自动绑定，commitBind 延后到真正写任务前提交；
 * - 未绑定 + ≥2 个打开的任务视图：选择器置顶并标记打开项，选中后立即绑定；
 * - 未绑定 + 0 个打开视图：与现状一致，弹完整选择器；
 * - 取消 / 无候选：返回 null，零改动。
 */
export async function ensureLinkedTargetFile(
	app: App,
	sourceFile: TFile,
	tasksRootPath: string,
	options?: { extraWorkspaces?: readonly Workspace[] },
): Promise<LinkedTargetResolution | null> {
	const resolved = resolveLinkedTask(app, sourceFile, tasksRootPath);
	if (resolved.status === 'ok') {
		return { file: resolved.file, commitBind: null };
	}
	if (resolved.status === 'invalid') {
		new Notice(t('notice.linkedTask.invalidBinding'));
		return null;
	}

	const openFiles = collectOpenTaskViewFiles(app, {
		tasksRootPath,
		sourcePath: sourceFile.path,
		extraWorkspaces: options?.extraWorkspaces,
	});
	if (openFiles.length === 1) {
		const target = openFiles[0];
		if (target) {
			return {
				file: target,
				commitBind: async () => {
					await bindSourceNoteToTask(app, sourceFile, target);
					new Notice(
						t('notice.linkedTask.autoBound', [target.basename]),
					);
				},
			};
		}
	}

	const candidates = app.vault
		.getMarkdownFiles()
		.filter((file) => isTaskSwitchTargetFile(file, tasksRootPath));
	if (candidates.length === 0) {
		new Notice(t('notice.linkedTask.noTaskFile'));
		return null;
	}

	let picked: TFile | null;
	if (openFiles.length >= 2) {
		const openPaths = new Set(openFiles.map((file) => file.path));
		const ordered = orderTaskCandidates(
			candidates,
			openFiles.map((file) => file.path),
		);
		picked = await pickTaskFile(app, ordered, { openPaths });
	} else {
		picked = await pickTaskFile(app, candidates);
	}
	if (!picked) {
		return null;
	}
	await bindSourceNoteToTask(app, sourceFile, picked);
	new Notice(t('notice.linkedTask.bound', [picked.basename]));
	return { file: picked, commitBind: null };
}

/** R3：基于选区在绑定任务文件中创建顶层任务。 */
export async function runCreateTaskFromLinkedSelection(
	options: LinkedTaskCommandContext,
): Promise<void> {
	const { app, sourceFile, tasksRootPath } = options;
	const normalized = normalizeLinkedTaskSelection(options.selection);
	if (normalized.length === 0) {
		return;
	}

	const resolution = await ensureLinkedTargetFile(
		app,
		sourceFile,
		tasksRootPath,
		{ extraWorkspaces: options.extraWorkspaces },
	);
	if (resolution === null) {
		return;
	}

	const writeOptions: LinkedTextWriteOptions = {
		extraWorkspaces: options.extraWorkspaces,
		...(resolution.commitBind ? { beforeWrite: resolution.commitBind } : {}),
	};
	await runCreateTaskFromLinkedText(
		app,
		resolution.file,
		normalized,
		writeOptions,
	);
}

/** R4：基于选区在绑定任务文件中用条目模板创建任务条目。 */
export async function runInsertEntryTemplateFromLinkedSelection(
	options: LinkedTaskCommandContext,
): Promise<void> {
	const { app, sourceFile, tasksRootPath, entryTemplateConfig } = options;
	const normalized = normalizeLinkedTaskSelection(options.selection);
	if (normalized.length === 0) {
		return;
	}

	const resolution = await ensureLinkedTargetFile(
		app,
		sourceFile,
		tasksRootPath,
		{ extraWorkspaces: options.extraWorkspaces },
	);
	if (resolution === null) {
		return;
	}

	const writeOptions: LinkedTextWriteOptions = {
		extraWorkspaces: options.extraWorkspaces,
		...(resolution.commitBind ? { beforeWrite: resolution.commitBind } : {}),
	};
	await runInsertEntryTemplateFromLinkedText(
		app,
		resolution.file,
		normalized,
		entryTemplateConfig,
		writeOptions,
	);
}

/** 命令 / 菜单统一入口：按命令 ID 分发到同一实现。 */
export async function executeLinkedTaskCommand(
	commandId: LinkedTaskCommandId,
	context: LinkedTaskCommandContext,
): Promise<void> {
	switch (commandId) {
		case 'itc-bind-linked-task':
			await runBindLinkedTaskCommand(
				context.app,
				context.sourceFile,
				context.tasksRootPath,
				{ extraWorkspaces: context.extraWorkspaces },
			);
			return;
		case 'itc-unbind-linked-task':
			await runUnbindLinkedTaskCommand(
				context.app,
				context.sourceFile,
				context.tasksRootPath,
			);
			return;
		case 'itc-create-task-from-linked-selection':
			await runCreateTaskFromLinkedSelection(context);
			return;
		case 'itc-insert-entry-template-from-linked-selection':
			await runInsertEntryTemplateFromLinkedSelection(context);
			return;
	}
}
