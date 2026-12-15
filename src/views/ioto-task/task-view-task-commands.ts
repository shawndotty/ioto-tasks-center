import { Notice } from 'obsidian';
import type { App } from 'obsidian';

import { t } from '../../lang/helpter';
import {
	buildTasksSectionHeading,
	buildTopLevelTaskLine,
	findSectionAtLine,
	findSectionByTitle,
	indentLevelOf,
	markAllChecklistItemsDone,
	parseChecklistItems,
	parseChecklistItemsInRange,
	parseSections,
	setTaskPin,
	setTaskRepeat,
	splitTaskLine,
	type NoteChecklistItem,
	type NoteSection,
} from '../../tasks-center/note-structure';
import {
	removeScalarPropertyInFile,
	writeQuotedScalarProperty,
} from '../../tasks-center/frontmatter-properties';
import {
	PRIMARY_SECTION_PROPERTY,
	computeSectionEndInsertion,
	readPrimarySectionTitle,
	resolvePrimarySection,
} from '../../tasks-center/primary-section';
import { sectionFoldKey } from './section-fold-key';
import { persistSectionFolds } from './task-view-section-fold';
import { shiftTrackedLines } from './task-view-filters';
import {
	computeSwapRange,
	findSiblingTarget,
	type SwapDirection,
} from '../../tasks-center/note-task-swap';
import { buildTaskDuplicatePlan } from '../../tasks-center/note-task-duplicate';
import { buildMultiControlEdit } from '../../tasks-center/note-task-multi-control';
import { buildMultiDoneEdit } from '../../tasks-center/note-task-multi-done';
import { buildMultiDuplicatePlan } from '../../tasks-center/note-task-multi-duplicate';
import { DuplicateTaskModal } from '../../ui/duplicateTaskModal';
import { isTemplateAvailableForProject } from '../../tasks-center/batch-task-template';
import { extractListPropertyValuesFromContent } from '../../tasks-center/task-creation';
import {
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	buildEntryTemplateLines,
	createEntryTemplateId,
	extractEntryTemplateVariables,
	renderEntryTemplate,
} from '../../tasks-center/task-entry-template';
import { parseEntryTemplateCommands } from '../../tasks-center/task-entry-template-command';
import { dispatchEntryTemplateCommands } from './task-entry-template-commands';
import {
	extractTaskDeliverables,
	parseDeliverableVariableIndex,
	resolveDeliverableBindings,
	templateUsesDeliverable,
	templateUsesNumberedDeliverables,
	toDeliverableLinkValue,
} from '../../tasks-center/task-entry-deliverable';
import {
	buildEntryTemplateSeedForLines,
	canCreateTemplateFromLines,
	entryTemplateNameForDate,
} from '../../tasks-center/entry-template-from-entry';
import { resolveAvailableProjectNames } from '../../ui/settings-tab/helpers';
import { EntryTemplateEditModal } from '../../ui/entryTemplateEditModal';
import {
	DeliverableMappingModal,
	DeliverableSelectModal,
	EntryTemplateSelectModal,
	EntryTemplateVariablesModal,
} from '../../ui/entryTemplateModals';
import type { TaskViewHost } from './task-view-host';
import {
	RUN_TASK_COMMAND_ID,
	type CommandRegistryLike,
	type ToolbarButtonClickContext,
} from './task-view-constants';
import { lineAt, countContinuationLines } from './task-view-helpers';
import { runLineAction } from './task-view-editor-handlers';
import { commitBlockRange, commitTaskLineAction } from './commit-task-line';
import { collectCardLines, pickNeighborOutside } from './card-navigation';
import {
	activeMultiCount,
	clearMultiSelection,
} from './task-view-multi-selection';

/**
 * 命令面板 / 快捷键入口：仅转发到 `addTask`，不复制逻辑。
 * 工具栏 Shift+点击转调 `insertEntryTemplate()`
 * （[[Discuss-20261007-062838]] §六：`context` 缺省即普通添加）。
 */
export function triggerAddTask(
	view: TaskViewHost,
	context?: ToolbarButtonClickContext,
): void {
	if (context?.shiftKey) {
		void view.insertEntryTemplate();
		return;
	}
	void view.addTask();
}

/** 供 main.ts 的 checkCallback 判定命令是否可用：与按钮只读态隐藏同口径。 */
export function canAddTask(view: TaskViewHost): boolean {
	return view.file !== null && view.supportsInlineEdit();
}

/** 供 main.ts 的 checkCallback 判定「插入条目模板」命令是否可用（同 canAddTask 口径）。 */
export function canInsertEntryTemplate(view: TaskViewHost): boolean {
	return view.file !== null && view.supportsInlineEdit();
}

/**
 * 当前笔记 frontmatter 的 `Project` 值（取第一个为当前项目名）。
 * `view.data` 在 `setViewData` 之前仍是 `null`，而 `onOpen` 建工具栏时就会经
 * `hasAvailableEntryTemplate()` 走到这里 —— 若直接解引用会抛错、把 `buildToolbar()`
 * 打断在「添加」按钮之前，待 `setViewData` 再建一次就成了「两排 toolbar」
 * （[[Report-20261007-070144]]）。故先兜底成空串。
 */
export function resolveCurrentProjectNames(view: TaskViewHost): string[] {
	return extractListPropertyValuesFromContent(view.data ?? '', 'Project');
}

export function resolveCurrentSubject(view: TaskViewHost): string {
	return (
		extractListPropertyValuesFromContent(view.data ?? '', 'Subject')[0] ??
		''
	);
}

/**
 * 「插入条目模板…」主入口（[[Plan-20261006-225329]] §5.4）：
 * 门禁 → 项目过滤 → 选模板 → 收变量 → 求值/重定位 → 走 `runLineAction` 插入。
 */
export async function insertEntryTemplate(view: TaskViewHost): Promise<void> {
	if (!view.file || !view.supportsInlineEdit()) {
		return; // 只读降级：静默（同「添加任务」口径 1605-1607）
	}

	const config = view.entryTemplateProvider();
	if (!config.enabled || config.templates.length === 0) {
		new Notice(t('notice.entryTemplate.notConfigured'));
		return;
	}

	const projectNames = resolveCurrentProjectNames(view);
	const currentProject = projectNames[0] ?? '';
	const available = config.templates.filter((template) =>
		isTemplateAvailableForProject(template, currentProject),
	);
	if (available.length === 0) {
		new Notice(t('notice.entryTemplate.noTemplateForProject'));
		return;
	}

	// 锚点在提交前快照：`commitEdit` 会清掉 `editingLine`。
	const anchorLine = view.selectedLine ?? view.editingLine;
	await view.commitEdit();

	const onlyTemplate = available[0];
	const template =
		available.length === 1
			? onlyTemplate
			: await new EntryTemplateSelectModal(
					view.app,
					available,
					currentProject,
				).openAndGetValue();
	if (!template) {
		return;
	}

	const { cleanedContent, commands } = parseEntryTemplateCommands(
		template.content,
	);
	const variables = extractEntryTemplateVariables(cleanedContent);
	let values: Record<string, string> = {};
	if (variables.length > 0) {
		const collected = await new EntryTemplateVariablesModal(
			view.app,
			variables,
		).openAndGetValue();
		if (!collected) {
			return;
		}
		values = collected;
	}

	const rendered = renderEntryTemplate(cleanedContent, values, {
		now: new Date(),
		project: currentProject,
		subject: resolveCurrentSubject(view),
	});

	const raw = anchorLine !== null ? lineAt(view, anchorLine) : '';
	const inserted = await insertRenderedEntryTemplate(
		view,
		anchorLine,
		raw,
		rendered,
	);
	if (inserted) {
		await dispatchEntryTemplateCommands(view, template.name, commands);
	}
}

/**
 * 已渲染的条目模板落点：主任务区命中时优先于锚点，交给 `appendTaskBlock` 落主任务区末尾
 * （与普通「添加任务」同口径，[[Research-20261212-160214]]）；未标记主任务区 → 有锚点时
 * 插到源卡片（含续行）之后同级；无锚点 → 追加到末条任务之后。
 * `insertEntryTemplate` 与 `createTaskFromDeliverable` 共用。
 */
async function insertRenderedEntryTemplate(
	view: TaskViewHost,
	anchorLine: number | null,
	rawLine: string,
	rendered: string,
): Promise<boolean> {
	const primary = resolvePrimarySection(view.data);
	if (anchorLine !== null && primary.status !== 'ok') {
		const parts = splitTaskLine(rawLine);
		const built = buildEntryTemplateLines(rendered, {
			line: rawLine,
			indentLevel: parts ? indentLevelOf(parts.indent) : 0,
			listMarker: parts?.listMarker ?? '- ',
		});
		if (built.lines.length === 0) {
			return false;
		}
		const nextEditLine =
			anchorLine + 1 + countContinuationLines(view, anchorLine);
		await runLineAction(
			view,
			anchorLine,
			rawLine,
			(line) => [line, ...built.lines],
			nextEditLine,
			{
				insertAfterContinuations: true,
				animateRecentSwap: true,
				caretOffset: built.firstLineCursorOffset,
			},
		);
		return true;
	}

	// 主任务区命中（status === 'ok'）或无锚点：交给 appendTaskBlock 落主任务区末尾 / 末条任务之后。
	const built = buildEntryTemplateLines(rendered, {
		line: '- ',
		indentLevel: 0,
		listMarker: '- ',
	});
	if (built.lines.length === 0) {
		return false;
	}
	await appendTaskBlock(view, () => built.lines, {
		caretOffset: built.firstLineCursorOffset,
	});
	return true;
}

export async function addTask(view: TaskViewHost): Promise<void> {
	await appendTaskBlock(view, (referenceLine) => [
		buildTopLevelTaskLine(referenceLine, ''),
	]);
}

/**
 * 「添加任务」与「无锚点插入条目模板」共用的三段式落点：
 * 文件末条之后 → `任务` Section 段首 → 文末新建 `# 任务` 段。
 *
 * `buildNewLines(referenceLine)` 返回要追加的行（不含定位行本身）：既有的
 * 「添加任务」传「一条顶层空任务」，条目模板传模板展开后的多行。
 * 逐字保持原 `addTask` 的行为（[[Plan-20261006-225329]] §5.1）。
 */
export async function appendTaskBlock(
	view: TaskViewHost,
	buildNewLines: (referenceLine: string) => string[],
	options?: { caretOffset?: number | null },
): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) {
		return;
	}

	// 落点可能是文件级（末条任务之后 / `任务` 段首 / 文末新建段），通常不在聚焦节内：
	// 先退出「只看本节」，否则新任务插在隐藏区、用户看不到
	// （[[Research-20261019-131228]] §4.6）。
	if (view.sectionZoomLine !== null) {
		view.exitSectionZoom();
	}

	// 先落盘未提交正文，否则 runLineAction 里的 destroyActiveEditor 会丢弃它。
	await view.commitEdit();

	// ① 最高优先级：笔记标记了主任务区 → 落到该 Section 末尾
	// （[[Plan-20261024-072014]] §4.1）。原三段落点一行不动，只在此前置分流。
	const primary = resolvePrimarySection(view.data);
	if (primary.status === 'ok') {
		// 折叠态不展开 → 新任务落进看不见的块，紧随的 beginEdit 打在隐藏卡上
		const foldKey = sectionFoldKey(primary.section.level, primary.section.title);
		if (view.collapsedSections.delete(foldKey)) {
			persistSectionFolds(view);
		}
		const plan = computeSectionEndInsertion(
			view.data,
			primary.section,
			buildNewLines('- '),
		);
		await runLineAction(
			view,
			plan.line,
			plan.originalLine,
			() => plan.nextLines,
			plan.nextEditLine,
			{
				animateRecentSwap: true,
				caretOffset: options?.caretOffset,
				dropFollowingLines: plan.dropFollowingLines,
			},
		);
		return;
	}
	if (primary.status === 'missing') {
		// fail-open：不清属性（自动清会静默吞掉用户意图），继续走原三段
		new Notice(
			t('notice.iotoTaskView.primarySectionMissing', [primary.title]),
		);
	}

	const items = parseChecklistItems(view.data, { includeEmpty: true });
	const last = items.length > 0 ? items[items.length - 1] : undefined;

	if (last) {
		// 文件级末条任务之后追加**顶层 0 级**任务。
		// 落点跨过末条任务的续行，避免新任务插到续行之前（同 insertSibling）。
		await runLineAction(
			view,
			last.line,
			lineAt(view, last.line),
			(raw) => [raw, ...buildNewLines(raw)],
			last.line + 1 + countContinuationLines(view, last.line),
			{
				insertAfterContinuations: true,
				animateRecentSwap: true,
				caretOffset: options?.caretOffset,
			},
		);
		return;
	}

	const section = findTasksSection(view);
	if (section) {
		// 无任务 → 在 `任务`/`Tasks` Section **段首**（标题行下一行）插入。
		await runLineAction(
			view,
			section.startLine,
			lineAt(view, section.startLine),
			(heading) => [heading, ...buildNewLines('- ')],
			section.startLine + 1,
			{
				animateRecentSwap: true,
				caretOffset: options?.caretOffset,
			},
		);
		return;
	}

	// 无 Section → 文末新建 `# 任务`（en `# Tasks`）再建任务。
	// 裸标题只用于 findTasksSection 的精确匹配（见 :1471），写进笔记时必须补 `# `，
	// 否则建出的是普通段落而非标题块。
	const sectionTitle = buildTasksSectionHeading(
		t('view.iotoTaskView.tasksSectionTitle'),
	);
	const lines = view.data.split('\n');
	const lastIndex = lines.length - 1;
	const lastLine = lines[lastIndex] ?? '';

	if (view.data.length === 0) {
		await runLineAction(
			view,
			0,
			'',
			() => [sectionTitle, ...buildNewLines('- ')],
			1,
			{
				animateRecentSwap: true,
				caretOffset: options?.caretOffset,
			},
		);
		return;
	}

	if (lastLine.trim() === '') {
		// 末行已是空行：直接复用为分隔，避免双空行。
		await runLineAction(
			view,
			lastIndex,
			lastLine,
			() => ['', sectionTitle, ...buildNewLines('- ')],
			lastIndex + 2,
			{
				animateRecentSwap: true,
				caretOffset: options?.caretOffset,
			},
		);
		return;
	}

	await runLineAction(
		view,
		lastIndex,
		lastLine,
		(raw) => [raw, '', sectionTitle, ...buildNewLines('- ')],
		lastIndex + 3,
		{
			animateRecentSwap: true,
			caretOffset: options?.caretOffset,
		},
	);
}

/** 按当前语言标题（去空白精确相等、多命中取最靠前）找 `任务`/`Tasks` Section。 */
export function findTasksSection(view: TaskViewHost): ReturnType<typeof findSectionByTitle> {
	return findSectionByTitle(
		view.data,
		t('view.iotoTaskView.tasksSectionTitle'),
	);
}

export async function runTask(view: TaskViewHost): Promise<void> {
	// 先落盘（标题 + 续写），再派发：`executeCommandById` 内部走被包装的
	// `executeCommand`，对方 `resolveRunGate` 会立刻读盘。
	await view.flushInlineEdits();

	const registry = (view.app as App & { commands?: CommandRegistryLike })
		.commands;
	if (
		!registry?.commands ||
		!(RUN_TASK_COMMAND_ID in registry.commands) ||
		!registry.executeCommandById
	) {
		new Notice(t('notice.iotoTaskView.runTaskUnavailable'));
		return;
	}

	await Promise.resolve(registry.executeCommandById(RUN_TASK_COMMAND_ID));
}

/** 供 main.ts 门控「全部标记完成」：与 canAddTask 同口径（只读态隐藏）。 */
export function canMarkAllTasksDone(view: TaskViewHost): boolean {
	return view.file !== null && view.supportsInlineEdit();
}

/**
 * Task View 侧「把当前文件所有任务标记为完成」：
 * 文件级全量（不随 `onlyPending` 等视图过滤缩小范围）；无改动即不写盘、不弹「完成」。
 * 写盘只经已登记的 `view.applyOutcome()`（CallExpression），不直写 `view.data`。
 */
export async function markAllTasksDone(view: TaskViewHost): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) {
		return; // 只读降级：静默
	}

	// ① 先落盘在册编辑器（卡片 / 续写 / Section），避免与未提交正文双写错位
	await view.flushInlineEdits();

	// ② 先判是否有改动（幂等：无改动不写盘）
	const preview = markAllChecklistItemsDone(view.data);
	if (preview.changedLines.length === 0) {
		new Notice(t('notice.markAllTasksDone.none'));
		return;
	}

	// ③ 原子读改写；回调内按「最新 content」重算（并发外部写入自洽，同 commitTaskLineAction 红线）
	let changed = 0;
	let nextContent = '';
	await view.app.vault.process(file, (content) => {
		const result = markAllChecklistItemsDone(content);
		changed = result.changedLines.length;
		nextContent = result.content;
		return result.content === content ? content : result.content;
	});

	if (changed === 0) {
		new Notice(t('notice.markAllTasksDone.none'));
		return;
	}

	// ④ 同步 data/lastLoadedText（走已登记写点）+ 重绘（对齐 runLineAction 收尾）
	view.applyOutcome({ status: 'ok', content: nextContent });
	view.renderNote(view.data);

	// ⑤ 反馈
	new Notice(t('notice.markAllTasksDone.done', [String(changed)]));
}

/* ------------------------------------------------------------------ *
 * 条目 pin 切换（[[Plan-20261022-200135]] §3 S4）
 *
 * pin 是纯视图语义（`#ioto/pin`）：只影响「显示最近任务」的保留集，
 * 不参与执行。写盘走单行原地改，行号不变。
 * ------------------------------------------------------------------ */

/** 行内是否已 pin（复用解析层，不做第二套字符串分析）。 */
function isPinnedLine(line: string): boolean {
	return (
		splitTaskLine(line)?.controls.some((control) => control.kind === 'pin') ===
		true
	);
}

/** 行内是否已 repeat（复用解析层，不做第二套字符串分析）。 */
function isRepeatedLine(line: string): boolean {
	return (
		splitTaskLine(line)?.controls.some(
			(control) => control.kind === 'repeat',
		) === true
	);
}

/** 供 main.ts 的 checkCallback 门控：有选中卡且可写。 */
export function canToggleSelectedTaskPin(view: TaskViewHost): boolean {
	return (
		view.file !== null && view.supportsInlineEdit() && view.selectedLine !== null
	);
}

/**
 * pin / repeat 的公共写回：**显式行号**，不读 `selectedLine`
 * （[[Plan-20261023-104335]] M2/M3：右键在放大态 / 正编辑另一张卡时改选不可靠）。
 *
 * ① 先落盘在册编辑器 → ② `commitTaskLineAction`（data-line 定位 + originalLine
 * 二次定位 + unchanged 短路 + conflict 三态）→ ③ `applyOutcome` + 整树重绘 + Notice。
 * 与 `indentSelected` / `deleteSelected` 同构，取代裸 `vault.process`（M4）。
 */
async function toggleTaskControl(
	view: TaskViewHost,
	line: number,
	kind: 'pin' | 'repeat',
): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) return;

	// ① 先落盘在册编辑器，避免与未提交正文双写错位（与 markAllTasksDone 同序）
	await view.flushInlineEdits();

	const transform =
		kind === 'pin'
			? (raw: string) => setTaskPin(raw, !isPinnedLine(raw))
			: (raw: string) => setTaskRepeat(raw, !isRepeatedLine(raw));

	const outcome = await commitTaskLineAction(view.app, file, {
		line,
		originalLine: view.lineAt(line),
		transform,
	});
	// 🔴 红线：data / lastLoadedText 必须同步
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		view.renderNote(view.data);
		return;
	}
	if (outcome.status !== 'ok') return; // unchanged：目标态已达，无写盘、无重绘

	view.renderNote(view.data);
	const nextLine = view.lineAt(line);
	new Notice(
		t(
			kind === 'pin'
				? isPinnedLine(nextLine)
					? 'notice.iotoTaskView.pinAdded'
					: 'notice.iotoTaskView.pinRemoved'
				: isRepeatedLine(nextLine)
					? 'notice.iotoTaskView.repeatAdded'
					: 'notice.iotoTaskView.repeatRemoved',
		),
	);
}

/** 右键菜单：给**指定行**加 / 去 `#ioto/pin`。 */
export async function toggleTaskPin(
	view: TaskViewHost,
	line: number,
): Promise<void> {
	await toggleTaskControl(view, line, 'pin');
}

/** 右键菜单：给**指定行**加 / 去 `#ioto/repeat`。 */
export async function toggleTaskRepeat(
	view: TaskViewHost,
	line: number,
): Promise<void> {
	await toggleTaskControl(view, line, 'repeat');
}

/** 命令入口（`itc-toggle-task-pin`）：语义不变，改为委托 toggleTaskPin。 */
export async function toggleSelectedTaskPin(view: TaskViewHost): Promise<void> {
	const line = view.selectedLine;
	if (!canToggleSelectedTaskPin(view) || line === null) return;
	await toggleTaskPin(view, line);
}

/* ------------------------------------------------------------------ *
 * 批量 pin / repeat（[[Plan-20261104-060428]] C9）
 *
 * 长度 1 委托既有单行路径（零回归，含既有 Notice 键）；≥2 走**一次**原子区间写，
 * 重绘后不调 `applySelection` / `select`（那会清掉多选）。
 * ------------------------------------------------------------------ */

/**
 * 批量设置 pin / repeat 到**统一目标态** `on`。
 *
 * 🔴 `on` 由菜单层给出（`!pinned`），这里不逐行取反：混合态必须被拉平。
 */
export async function setTasksControl(
	view: TaskViewHost,
	lines: readonly number[],
	kind: 'pin' | 'repeat',
	on: boolean,
): Promise<void> {
	const targets = [...new Set(lines)].sort((a, b) => a - b);
	if (targets.length === 0) return;

	const single = targets[0];
	if (targets.length === 1 && single !== undefined) {
		// 单选：保持原有「取反 + 单行 Notice」语义，行为逐字节不变
		await toggleTaskControl(view, single, kind);
		return;
	}

	const file = view.file;
	if (!file || !view.supportsInlineEdit()) return;

	// ① 先落盘在册编辑器，避免与未提交正文双写错位
	await view.flushInlineEdits();

	// ② 一次算完窗口编辑；零改动 → 静默返回（不写盘、不重绘、不弹 Notice）
	const plan = buildMultiControlEdit(view.data, targets, kind, on);
	if (!plan || plan.changedLines.length === 0) return;

	// ③ 一次原子区间写
	const outcome = await commitBlockRange(view.app, file, {
		...plan.edit,
		nextText: '', // `nextLines` 通道优先，这里只为满足选项形状
	});
	// 🔴 红线：data / lastLoadedText 必须同步
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		view.renderNote(view.data);
		new Notice(t('notice.iotoTaskView.commitConflict'));
		return;
	}
	if (outcome.status !== 'ok') {
		view.renderNote(view.data);
		return;
	}

	// ④ 重绘；**不** applySelection / select —— 那会清掉多选。
	// `syncSelectionClass` 会按锚点 + 成员自动回填类，滚动位置由 renderNote 的
	// 捕获-恢复保住。
	view.renderNote(view.data);

	// ⑤ Notice：条数 = 实际变化的行数（不是目标行数）
	const changed = String(plan.changedLines.length);
	new Notice(
		t(
			kind === 'pin'
				? on
					? 'notice.iotoTaskView.pinAddedMany'
					: 'notice.iotoTaskView.pinRemovedMany'
				: on
					? 'notice.iotoTaskView.repeatAddedMany'
					: 'notice.iotoTaskView.repeatRemovedMany',
			[changed],
		),
	);
}

/** 右键菜单：把**指定行集合**的 pin 统一设为 `pinned`。 */
export async function setTasksPin(
	view: TaskViewHost,
	lines: readonly number[],
	pinned: boolean,
): Promise<void> {
	await setTasksControl(view, lines, 'pin', pinned);
}

/** 右键菜单：把**指定行集合**的 repeat 统一设为 `repeated`。 */
export async function setTasksRepeat(
	view: TaskViewHost,
	lines: readonly number[],
	repeated: boolean,
): Promise<void> {
	await setTasksControl(view, lines, 'repeat', repeated);
}

/* ------------------------------------------------------------------ *
 * 批量「标记为完成」（[[Plan-20261104-063936]] C7）
 *
 * 只改勾选位 → 行数不变 → 行号不漂移，因此 `targets` / `neighbor` /
 * `selectedLine` 都不需要 remap（与批量删除最大的差别）。
 * 唯一的新分支：`onlyPending` 下目标卡全部消失，必须「清集合 + 就近选」。
 *
 * 口径（不要「顺手补」）：
 * - 长度 1 不分支：菜单层根本不给入口；函数按行集合写（幂等）。
 * - 单向：没有 `on` 参数、没有取反；反向入口是卡片 checkbox（二态）。
 * - 不级联子任务：只改 `lines` 点名行。
 * - 不提供撤销：`vault.process` 不进编辑器 undo 栈（与批量删除同口径）。
 * - 不加运行中门禁：与 pin / repeat 一致，执行器按行号 + 内容定位。
 * ------------------------------------------------------------------ */

/** 右键菜单：把**指定行集合**的任务标为完成。 */
export async function markTasksDone(
	view: TaskViewHost,
	lines: readonly number[],
): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) return; // 只读降级：静默

	const targets = [...new Set(lines)].sort((a, b) => a - b);
	if (targets.length === 0) return;

	// ① 在册编辑器先落盘，避免与未提交正文双写错位
	await view.flushInlineEdits();

	// ② 一次算完窗口编辑
	const plan = buildMultiDoneEdit(view.data, targets);
	if (!plan) return;
	if (plan.changedLines.length === 0) {
		new Notice(t('notice.iotoTaskView.doneTasksNone'));
		return;
	}

	// ③ 写盘前抓落点：重绘后目标卡已不在 DOM（onlyPending）
	const neighbor = view.filters.onlyPending
		? pickNeighborOutside(collectCardLines(view.contentEl), targets)
		: null;

	// ④ 一次原子区间写
	const outcome = await commitBlockRange(view.app, file, {
		...plan.edit,
		nextText: '', // `nextLines` 通道优先，这里只为满足选项形状
	});
	// 🔴 红线：data / lastLoadedText 必须同步
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		view.renderNote(view.data);
		new Notice(t('notice.iotoTaskView.commitConflict'));
		return;
	}
	if (outcome.status !== 'ok') {
		view.renderNote(view.data);
		return;
	}

	// ⑤ 重绘与收尾：只有 onlyPending 需要显式收拾选中态
	if (view.filters.onlyPending) {
		// 目标卡已全部消失：不清集合 → `syncSelectionClass` 会把锚点兜底到
		// **第一张可见卡**（用户看到「选中跳到顶部」）；清了不选邻居 → 焦点断档。
		clearMultiSelection(view);
		view.selectedLine = null;
		view.renderNote(view.data);
		if (neighbor !== null) {
			view.applySelection(neighbor);
		} else {
			view.refreshDeleteButtonVisibility();
		}
	} else {
		// 行数不变：多选类由 `syncSelectionClass` 按锚点 + 成员自动回填，滚动位置
		// 由 renderNote 的捕获-恢复保住。🔴 不调 applySelection（会清多选）。
		view.renderNote(view.data);
	}

	// ⑥ Notice：条数 = 实际变化的行数（不是目标行数）
	const changed = String(plan.changedLines.length);
	new Notice(
		plan.repeatLines.length > 0
			? t('notice.iotoTaskView.doneTasksWithRepeat', [
					changed,
					String(plan.repeatLines.length),
				])
			: t('notice.iotoTaskView.doneTasks', [changed]),
	);
}

/* ------------------------------------------------------------------ *
 * 创建任务副本（[[Plan-20261023-145916]]）
 *
 * 写盘复用 `commitBlockRange`（一次原子区间替换），不新增写盘原语。
 * 链路照 `swapSelectedTask`：守卫 → 算块 → 原子写 → 同步 data → 重建 → 回填选中。
 * ------------------------------------------------------------------ */

/** 供 main.ts 的 checkCallback 门控：有选中卡且可写。 */
export function canDuplicateTask(view: TaskViewHost): boolean {
	return (
		view.file !== null &&
		view.supportsInlineEdit() &&
		view.selectedLine !== null
	);
}

/**
 * 把 `line` 那张卡整块复制一份（任务行 + 续写区 + 整棵子树），副本落在**块尾**。
 *
 * 有续写区时先问「是否连同续写区」，无续写区零交互直接复制。复制完只选中副本
 * 并滚入视野，**不进编辑**（Johnny 已拍板，Plan §二 #3）。
 */
export async function duplicateTask(
	view: TaskViewHost,
	line: number,
): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) {
		return; // 只读降级：静默
	}

	// ① 守卫：先落盘在册编辑器，否则复制的是旧字节
	await view.flushInlineEdits();
	// ② 守卫：放大态重绘后 restoreZoom 会停在原卡，新副本看不见
	if (view.zoomLine !== null) {
		view.exitZoom();
	}
	// ③ 守卫：撤待删除确认遮罩（与 swapSelectedTask 同序）
	view.cancelPendingDelete(false);

	// ④ 快照锚点：行号会随别的编辑漂移，原文用于弹窗关闭后的二次定位
	const originalLine = view.lineAt(line);
	if (splitTaskLine(originalLine) === null) {
		return; // 已不是任务行（stale data-line）
	}
	const ownContinuations = countContinuationLines(view, line);

	// ⑤ 有续写区才问；无续写区 → 零交互直接复制
	let includeContinuation = true;
	if (ownContinuations > 0) {
		const choice = await new DuplicateTaskModal(view.app, {
			continuationCount: ownContinuations,
		}).openAndPick();
		if (choice === null) {
			return; // 取消：不写盘
		}
		includeContinuation = choice === 'withContinuation';
	}

	// ⑥ 弹窗是长窗口：用**最新** data 重新定位 + 重算块
	const content = view.data;
	const lines = content.split('\n');
	let anchor = line;
	if (lines[anchor] !== originalLine) {
		anchor = lines.indexOf(originalLine);
		if (anchor < 0) {
			new Notice(t('notice.iotoTaskView.commitConflict'));
			await view.reloadFromVault();
			view.renderNote(view.data);
			return;
		}
	}

	const items = parseChecklistItems(content, { includeEmpty: true });
	const plan = buildTaskDuplicatePlan(content, items, anchor, {
		includeContinuation,
	});
	if (!plan) {
		new Notice(t('notice.iotoTaskView.commitConflict'));
		await view.reloadFromVault();
		view.renderNote(view.data);
		return;
	}

	// ⑦ 一次原子区间重写（块 = 原块 + 副本）
	const outcome = await commitBlockRange(view.app, file, {
		startLine: plan.start,
		endLine: plan.end,
		originalLines: plan.originalLines,
		nextText: plan.nextLines.join('\n'),
	});
	// 🔴 红线：data / lastLoadedText 必须同步
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		view.renderNote(view.data);
		return;
	}
	if (outcome.status !== 'ok') {
		return; // unchanged：理论不可达（副本必然改变文本），防御性短路
	}

	// ⑧ 结构性变更 → 整树重建 → 选中副本并滚入视野（不进编辑）
	view.selectedLine = plan.duplicateLine;
	view.renderNote(view.data, { animateRecentSwap: true });
	view.applySelection(plan.duplicateLine);
	new Notice(t('notice.iotoTaskView.duplicateCreated'));
}

/**
 * 右键菜单「基于此条目创建条目模板」（[[Plan-20261204-063321]] §2.4 /
 * [[Plan-20261205-082459]] §2.4）：弹既有 `EntryTemplateEditModal` 并按目标行预填，
 * 确认后写进 `entryTemplateConfig`。单选走原路径；多选经层级门禁后逐块归一。
 * 只写插件设置、不改笔记正文，不重绘 Task View（保留选中态）。
 */
export async function createEntryTemplateFromEntry(
	view: TaskViewHost,
	lines: readonly number[],
): Promise<void> {
	const file = view.file;
	if (!file || lines.length === 0) {
		return; // 菜单已置灰 / 空集合：兜底
	}

	// ① 卡片可能正在内联编辑，不落盘会取到旧字节
	await view.flushInlineEdits();

	// ② 快照每个目标行的原文：非任务行直接放弃（stale data-line）
	const originals = new Map<number, string>();
	for (const line of new Set(lines)) {
		const original = view.lineAt(line);
		if (splitTaskLine(original) === null) {
			return;
		}
		originals.set(line, original);
	}

	// ③ 弹窗是长窗口：用最新 `view.data` 二次定位，防行号漂移把别的卡片做成模板。
	// 逐行定位：原行号文本相等优先；不等（或被占用）时取原文最近且未被占用的候选，
	// 避免两行相同文本（如两行 `- [ ] 子任务`）被裸 indexOf 命中错行。
	const data = view.data;
	const rawLines = data.split('\n');
	const located: number[] = [];
	const used = new Set<number>();
	for (const line of [...originals.keys()].sort((a, b) => a - b)) {
		const original = originals.get(line);
		if (original === undefined) {
			return;
		}
		let anchor = line;
		if (rawLines[anchor] !== original || used.has(anchor)) {
			let best = -1;
			let bestDistance = Number.POSITIVE_INFINITY;
			for (let i = 0; i < rawLines.length; i += 1) {
				if (rawLines[i] !== original || used.has(i)) {
					continue;
				}
				const distance = Math.abs(i - line);
				if (distance < bestDistance) {
					bestDistance = distance;
					best = i;
				}
			}
			anchor = best;
		}
		if (anchor < 0) {
			new Notice(t('notice.iotoTaskView.commitConflict'));
			await view.reloadFromVault();
			return;
		}
		used.add(anchor);
		located.push(anchor);
	}
	const targets = located;

	// ④ 门禁兜底：与菜单置灰共用同一纯函数（菜单用右键瞬间 view.data，这里用 flush 后的）
	if (!canCreateTemplateFromLines(data, targets)) {
		return;
	}

	// ⑤ 种子 + 可用项目列表（设置页同款口径；单行委托既有函数，零回归）
	const seed = buildEntryTemplateSeedForLines(
		data,
		targets,
		view.resolveCurrentProjectNames()[0] ?? '',
		entryTemplateNameForDate(new Date()),
	);
	if (!seed) {
		return;
	}
	const availableProjects = resolveAvailableProjectNames(
		view.app,
		view.tasksRootPathProvider(),
	);

	// ⑥ 取消 → 零写盘、零 Notice；`create` + 非空正文不会被 `- [ ] ` 覆盖
	const result = await new EntryTemplateEditModal(
		view.app,
		{ id: createEntryTemplateId(), ...seed },
		availableProjects,
		'create',
	).openAndGetValue();
	if (!result) {
		return;
	}

	// ⑦ 写配置：内部规范化 + saveSettings + 广播到已开视图，不整树重绘
	const config = view.entryTemplateProvider();
	await view.updateEntryTemplateConfig({
		enabled: true,
		templates: [...config.templates, result],
	});
	new Notice(t('notice.entryTemplate.createdFromEntry', [result.name]));
}

/** 供 main.ts 的 checkCallback 判定「基于交付物使用条目模板（选中卡）」命令是否可用。 */
export function canCreateTaskFromDeliverable(view: TaskViewHost): boolean {
	return (
		view.file !== null &&
		view.supportsInlineEdit() &&
		view.selectedLine !== null &&
		activeMultiCount(view) === 1
	);
}

/**
 * 右键菜单「基于交付物使用条目模板」（[[Plan-20261215-055616]] §三 阶段 3）：
 * 从被右键任务行的 `@[[…]]` 交付物取值，自动填入条目模板的 `{{deliverable}}` 并创建新任务。
 * 右键入口仅桌面端；命令入口（[[Plan-20261216-055711]]）跨平台，均为单选卡片、可写状态（菜单层已置灰，这里兜底）。
 */
export async function createTaskFromDeliverable(
	view: TaskViewHost,
	lines: readonly number[],
): Promise<void> {
	if (!view.file || !view.supportsInlineEdit() || lines.length !== 1) {
		return;
	}
	const sourceLine = lines[0];
	if (sourceLine === undefined) {
		return;
	}

	// ① 卡片可能正在内联编辑，不落盘会取到旧字节
	await view.flushInlineEdits();

	// ② 快照源行原文，从任务行 body 提取 `@[[…]]` 交付物（续行不算）
	const rawLine = view.lineAt(sourceLine);
	const tokens = extractTaskDeliverables(rawLine);
	if (tokens.length === 0) {
		new Notice(t('notice.entryTemplate.noDeliverable'));
		return;
	}

	// ③ 模板：仅列当前项目可用且显式使用交付物变量的模板（先选模板，才能按变量模式分发）
	const config = view.entryTemplateProvider();
	if (!config.enabled || config.templates.length === 0) {
		new Notice(t('notice.entryTemplate.notConfigured'));
		return;
	}
	const currentProject = resolveCurrentProjectNames(view)[0] ?? '';
	const available = config.templates.filter(
		(template) =>
			isTemplateAvailableForProject(template, currentProject) &&
			templateUsesDeliverable(template.content),
	);
	if (available.length === 0) {
		new Notice(t('notice.entryTemplate.noDeliverableTemplate'));
		return;
	}
	const onlyTemplate = available[0];
	const template =
		available.length === 1
			? onlyTemplate
			: await new EntryTemplateSelectModal(
					view.app,
					available,
					currentProject,
				).openAndGetValue();
	if (!template) {
		return;
	}

	const { cleanedContent, commands } = parseEntryTemplateCommands(
		template.content,
	);

	// ④ 按模板变量模式分发：编号模式按序映射，裸模式沿用单选
	const deliverableValues = tokens.map(toDeliverableLinkValue);
	const values: Record<string, string> = {};
	let boundNames: string[] = [];
	if (templateUsesNumberedDeliverables(cleanedContent)) {
		const bindings = resolveDeliverableBindings(
			cleanedContent,
			deliverableValues,
		);
		Object.assign(values, bindings.values);
		boundNames = bindings.boundNames;
		const boundIndexes = new Set(
			boundNames
				.map((name) => parseDeliverableVariableIndex(name))
				.filter((index): index is number => index !== null),
		);
		if (boundIndexes.size >= 2) {
			const confirmed = await new DeliverableMappingModal(
				view.app,
				boundNames.map((name) => ({
					name,
					value: values[name] ?? '',
				})),
			).openAndGetValue();
			if (!confirmed) {
				return;
			}
		}
	} else {
		let deliverable = deliverableValues[0] ?? '';
		if (deliverableValues.length > 1) {
			const picked = await new DeliverableSelectModal(
				view.app,
				deliverableValues,
			).openAndGetValue();
			if (picked === null) {
				return;
			}
			deliverable = picked;
		}
		values[ENTRY_TEMPLATE_DELIVERABLE_VARIABLE] = deliverable;
		boundNames = [ENTRY_TEMPLATE_DELIVERABLE_VARIABLE];
	}

	// ⑤ 变量：已自动绑定 + deliverable 剔除，其余提示变量照常弹窗（无则跳过）
	const boundNameSet = new Set(boundNames);
	const variables = extractEntryTemplateVariables(cleanedContent).filter(
		(variable) =>
			!boundNameSet.has(variable.name) &&
			variable.name !== ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	);
	if (variables.length > 0) {
		const collected = await new EntryTemplateVariablesModal(
			view.app,
			variables,
		).openAndGetValue();
		if (!collected) {
			return;
		}
		Object.assign(values, collected);
	}

	// ⑥ 弹窗是长窗口：用快照原文在最新 `view.data` 二次定位，防行号漂移写错行
	const rawLines = view.data.split('\n');
	let anchor = sourceLine;
	if (rawLines[anchor] !== rawLine) {
		let best = -1;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (let i = 0; i < rawLines.length; i += 1) {
			if (rawLines[i] !== rawLine) {
				continue;
			}
			const distance = Math.abs(i - sourceLine);
			if (distance < bestDistance) {
				bestDistance = distance;
				best = i;
			}
		}
		anchor = best;
	}
	if (anchor < 0) {
		new Notice(t('notice.iotoTaskView.commitConflict'));
		await view.reloadFromVault();
		view.renderNote(view.data);
		return;
	}
	const currentRawLine = rawLines[anchor] ?? rawLine;

	// ⑦ 求值
	const rendered = renderEntryTemplate(cleanedContent, values, {
		now: new Date(),
		project: currentProject,
		subject: resolveCurrentSubject(view),
	});

	// ⑧ 落点：与 insertEntryTemplate 同一套主任务区 / 锚点逻辑
	const inserted = await insertRenderedEntryTemplate(
		view,
		anchor,
		currentRawLine,
		rendered,
	);
	if (inserted) {
		await dispatchEntryTemplateCommands(view, template.name, commands);
	}
}

/** 命令入口（`itc-create-task-from-deliverable`）：读 `selectedLine` 后委托既有 `createTaskFromDeliverable`。 */
export async function createTaskFromDeliverableFromSelection(
	view: TaskViewHost,
): Promise<void> {
	const line = view.selectedLine;
	if (!canCreateTaskFromDeliverable(view) || line === null) {
		return;
	}
	await createTaskFromDeliverable(view, [line]);
}

/** 命令入口（`itc-duplicate-task`）：从 `selectedLine` 取行号，与 pin 家族同构。 */
export async function duplicateSelectedTask(
	view: TaskViewHost,
): Promise<void> {
	const line = view.selectedLine;
	if (!canDuplicateTask(view) || line === null) {
		return;
	}
	await duplicateTask(view, line);
}

/**
 * 批量创建副本（[[Plan-20261104-060428]] C9）：每块各复制一份，副本落在各自块尾，
 * **一次**原子区间写。长度 1 委托既有单行路径（零回归）。
 *
 * 只弹一次续写区选择窗；`ownContinuationCount` = 组内求和，文案带任务块数。
 * 收尾：选中全部副本（锚点 = 第一份）。
 */
export async function duplicateTasks(
	view: TaskViewHost,
	lines: readonly number[],
): Promise<void> {
	const targets = [...new Set(lines)].sort((a, b) => a - b);
	if (targets.length === 0) {
		return;
	}
	const single = targets[0];
	if (targets.length === 1 && single !== undefined) {
		await duplicateTask(view, single);
		return;
	}

	const file = view.file;
	if (!file || !view.supportsInlineEdit()) {
		return; // 只读降级：静默
	}

	// ① 守卫：先落盘在册编辑器，否则复制的是旧字节
	await view.flushInlineEdits();
	// ② 守卫：放大态重绘后 restoreZoom 会停在原卡，新副本看不见
	if (view.zoomLine !== null) {
		view.exitZoom();
	}
	// ③ 守卫：撤待删除确认遮罩（与 duplicateTask 同序）
	view.cancelPendingDelete(false);

	// ④ 先算一遍只为取「续写区总行数 / 块数」决定是否弹窗
	const probe = buildMultiDuplicatePlan(view.data, targets, {
		includeContinuation: true,
	});
	if (!probe) {
		return; // 已不是任务块（stale data-line）
	}

	let includeContinuation = true;
	if (probe.ownContinuationCount > 0) {
		const choice = await new DuplicateTaskModal(view.app, {
			continuationCount: probe.ownContinuationCount,
			taskCount: probe.blocks.length,
		}).openAndPick();
		if (choice === null) {
			return; // 取消：不写盘
		}
		includeContinuation = choice === 'withContinuation';
	}

	// ⑤ 弹窗是长窗口：用**最新** data 重算（定位漂移由 originalLines 兜底）
	const plan = buildMultiDuplicatePlan(view.data, targets, {
		includeContinuation,
	});
	if (!plan) {
		new Notice(t('notice.iotoTaskView.commitConflict'));
		await view.reloadFromVault();
		view.renderNote(view.data);
		return;
	}

	// ⑥ 一次原子区间重写（A, A', B, B'）
	const outcome = await commitBlockRange(view.app, file, {
		...plan.edit,
		nextText: '', // `nextLines` 通道优先
	});
	// 🔴 红线：data / lastLoadedText 必须同步
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		view.renderNote(view.data);
		new Notice(t('notice.iotoTaskView.commitConflict'));
		return;
	}
	if (outcome.status !== 'ok') {
		return; // unchanged：防御性短路
	}

	// ⑦ 整树重建 → 选中全部副本（锚点 = 第一份）
	const firstCopy = plan.duplicateLines[0];
	if (firstCopy === undefined) {
		view.renderNote(view.data);
		return;
	}
	view.renderNote(view.data);
	view.applySelection(firstCopy);
	view.setMultiSelection(firstCopy, plan.duplicateLines.slice(1));
	new Notice(
		t('notice.iotoTaskView.duplicateTasksCreated', [
			String(plan.duplicateLines.length),
		]),
	);
}

/* ------------------------------------------------------------------ *
 * 主任务区标记（[[Plan-20261024-072014]] §4.4 / §4.5）
 *
 * 标记是**内容语义**（决定新任务写到哪里），真源在 frontmatter 的
 * `ioto-primary-task-section`，因此写盘走「原子写 / 删标量属性」。
 * ------------------------------------------------------------------ */

/**
 * 当前上下文能定位到的顶层 Section 起始行；无法定位 → `null`。
 *
 * 优先级 = 数组顺序：正在改标题 / 正在编辑本节 / 正在编辑某卡 / 续写区 /
 * 选中卡 / 放大卡 / 只看本节。hover 不参与（没有「鼠标停在哪」的瞬态状态）。
 */
export function resolveCurrentSectionLine(view: TaskViewHost): number | null {
	const candidates = [
		view.sectionTitleEditLine,
		view.sectionEditLine,
		view.editingLine,
		view.continuationLine,
		view.selectedLine,
		view.zoomLine,
		view.sectionZoomLine,
	];
	for (const line of candidates) {
		if (line === null || line === undefined) continue;
		const section = findSectionAtLine(view.data, line);
		if (section) return section.startLine;
	}
	return null;
}

/** 供 main.ts 门控：能定位到一个顶层 Section 才让命令出现。 */
export function canTogglePrimarySection(view: TaskViewHost): boolean {
	return (
		view.file !== null &&
		view.supportsInlineEdit() &&
		resolveCurrentSectionLine(view) !== null
	);
}

/** 二态切换：已标记该节 → 删键；否则写入该节标题（替换旧标记）。 */
export async function togglePrimarySection(
	view: TaskViewHost,
	startLine: number,
): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) return;

	// ① 先落盘在册编辑器（卡片 / 续写 / 标题），否则随后改 frontmatter 会与未提交正文错位
	await view.flushInlineEdits();

	const section = parseSections(view.data).find(
		(entry) => entry.startLine === startLine && entry.level > 0,
	);
	if (!section) return;

	// ② 判「是否已是标记目标」：按标题比，不按行号比（行号漂移后仍能取消）
	const oldContent = view.data;
	const isMarked = readPrimarySectionTitle(oldContent) === section.title;

	// ③ 原子写 / 删
	const newContent = isMarked
		? await removeScalarPropertyInFile(
				view.app,
				file,
				PRIMARY_SECTION_PROPERTY,
			)
		: await writeQuotedScalarProperty(
				view.app,
				file,
				PRIMARY_SECTION_PROPERTY,
				section.title,
			);

	// ④ frontmatter 行数变化 → 平移跟踪态（同 toggleFilter）
	const delta =
		newContent.split('\n').length - oldContent.split('\n').length;
	if (delta !== 0) {
		shiftTrackedLines(view, delta, oldContent, newContent);
	}

	// ⑤ 🔴 红线：data / lastLoadedText 一起同步，避免 TextFileView 回写旧字节
	view.data = newContent;
	view.lastLoadedText = newContent;
	view.renderNote(view.data);

	// ⑥ 反馈
	if (isMarked) {
		new Notice(t('notice.iotoTaskView.primarySectionUnmarked'));
		return;
	}
	const duplicates = parseSections(newContent).filter(
		(entry) => entry.level > 0 && entry.title === section.title,
	).length;
	new Notice(
		duplicates > 1
			? t('notice.iotoTaskView.primarySectionDuplicate', [
					section.title,
				])
			: t('notice.iotoTaskView.primarySectionMarked', [
					section.title,
				]),
	);
}

/** 命令入口：按当前上下文推导 Section，再二态切换。 */
export async function toggleCurrentPrimarySection(
	view: TaskViewHost,
): Promise<void> {
	const startLine = resolveCurrentSectionLine(view);
	if (startLine === null) return;
	await togglePrimarySection(view, startLine);
}

/* ------------------------------------------------------------------ *
 * 同级任务互换（[[Plan-20261014-194115]] §4.3）
 *
 * 写盘直接复用 `commitBlockRange`（一次原子区间替换，不新增写盘原语）。
 * ------------------------------------------------------------------ */

/** Section 正文起点：引导区（level 0）从 `startLine` 起，标题块从下一行起。 */
function sectionBodyStart(section: NoteSection): number {
	return section.level === 0 ? section.startLine : section.startLine + 1;
}

/**
 * 选中行所在 **Section** 的条目（绝对行号），供同级定位；不在任何 Section → `null`。
 *
 * `parseSections` 返回含嵌套子块的升序列表，`.find` 命中**最外层**（= 渲染层的顶层
 * Section，`renderTaskNote` 只对 roots 调 `renderSection`）；`items` 一旦限定在该
 * 区间内，「不越块」即自动成立，父级搜索天然止于块首。
 */
function sectionItemsForSwap(
	view: TaskViewHost,
	line: number,
): NoteChecklistItem[] | null {
	const content = view.data ?? '';
	const section = parseSections(content).find(
		(s) => line >= sectionBodyStart(s) && line <= s.endLine,
	);
	if (!section) {
		return null;
	}
	return parseChecklistItemsInRange(
		content,
		sectionBodyStart(section),
		section.endLine,
		{ includeEmpty: true },
	);
}

/** 供 main.ts 的 checkCallback 门控：与 canAddTask 同口径，另加「有可命中的同级目标」。 */
export function canSwapSelectedTask(
	view: TaskViewHost,
	direction: SwapDirection,
): boolean {
	if (view.file === null || !view.supportsInlineEdit()) {
		return false;
	}
	const line = view.selectedLine;
	if (line === null) {
		return false;
	}
	const items = sectionItemsForSwap(view, line);
	return items !== null && findSiblingTarget(items, line, direction) !== null;
}

/**
 * 把选中卡与其**同级**上 / 下兄弟整块对调（任务行 + 续写区 + 整棵子树）。
 *
 * 链路与 `deleteSelected` 同构：守卫（落盘 / 退放大 / 撤遮罩）→ 算块区间 →
 * 一次原子区间重写 → 同步 `data` → 整树重建 → 按**重算后的新行号**回填选中。
 */
export async function swapSelectedTask(
	view: TaskViewHost,
	direction: SwapDirection,
): Promise<void> {
	const file = view.file;
	if (!file || !view.supportsInlineEdit()) {
		return; // 只读降级：静默
	}

	// ① 守卫：先落盘在册编辑器（卡片 / 续写 / Section），否则按行号取块会取到旧字节
	await view.flushInlineEdits();
	// ② 守卫：半放大态不搬行号 —— 先退放大（对齐 runLineAction 的 exitZoom）
	if (view.zoomLine !== null) {
		view.exitZoom();
	}
	// ③ 守卫：撤待删除确认遮罩（对齐 select / applySelection）
	view.cancelPendingDelete(false);

	const current = view.selectedLine;
	if (current === null) {
		return;
	}
	const items = sectionItemsForSwap(view, current);
	if (!items) {
		return;
	}

	const target = findSiblingTarget(items, current, direction);
	if (target === null) {
		// 已是同级首 / 末条：不写盘，幂等 Notice
		new Notice(
			t(
				direction === 'next'
					? 'notice.iotoTaskView.swapNoNext'
					: 'notice.iotoTaskView.swapNoPrev',
			),
		);
		return;
	}

	const range = computeSwapRange(
		(view.data ?? '').split('\n'),
		items,
		current,
		target,
	);
	if (!range) {
		return;
	}

	const newSelectedLine =
		direction === 'next' ? range.aNewLine : range.bNewLine;

	// ④ 一次原子区间重写（range 级，绝不整篇序列化）
	const outcome = await commitBlockRange(view.app, file, {
		startLine: range.start,
		endLine: range.end,
		originalLines: range.originalLines,
		nextText: range.nextLines.join('\n'),
	});
	// 🔴 红线：data / lastLoadedText 必须同步（conflict 会弹 Notice）
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		view.renderNote(view.data);
		return;
	}
	if (outcome.status !== 'ok') {
		return; // unchanged：无写入、选中不动
	}

	// ⑤ 结构性变更 → 整树重建（带进出场动画）→ 按重算后的新行号回填选中
	view.selectedLine = newSelectedLine;
	view.renderNote(view.data, { animateRecentSwap: true });
	view.applySelection(newSelectedLine);
}
