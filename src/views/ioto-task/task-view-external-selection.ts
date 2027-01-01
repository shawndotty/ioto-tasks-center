/**
 * 外部写盘后选中新任务：一次性标记的消费与选中态回填
 * （[[Research-20270101-224118]] 方案 A）。
 *
 * - 只做「改 `selectedLine` + 让 `renderNote → syncSelectionClass` 回填类」，
 *   **不 focus、不进编辑态**（命令来自源笔记 / PDF / 浏览器，焦点留在原处）；
 * - 渲染后若新卡不可见（搜索过滤 / 折叠隐藏），撤销兜底改选并恢复原选中，
 *   不误选第一张可见卡。
 */
import { hasLiveEditor } from './task-view-editing-state';
import { clearMultiSelection } from './task-view-multi-selection';
import { isCardInZoomedSection } from './task-view-section-zoom';
import { queryCard } from './task-view-helpers';
import type { TaskViewHost } from './task-view-host';

export interface ExternalTaskSelectionTarget {
	path: string;
	expectedData: string;
	/** 新任务首行 0 基行号（写盘内核 `plan.newStartLine`）。 */
	line: number;
}

export function setExternalTaskSelection(
	view: TaskViewHost,
	target: ExternalTaskSelectionTarget | null,
): void {
	view.pendingExternalTaskSelection = target;
}

/** 消费一次性选中标记并**总是清空**；仅路径与写入结果双双匹配时返回行号。 */
export function consumeExternalTaskSelection(
	view: TaskViewHost,
	data: string,
): number | null {
	const pending = view.pendingExternalTaskSelection;
	if (!pending) {
		return null;
	}
	view.pendingExternalTaskSelection = null;
	if (view.file?.path !== pending.path) {
		return null;
	}
	return data === pending.expectedData ? pending.line : null;
}

/** 是否允许把外部选中意图应用到当前视图（编辑中不打扰）。 */
export function canApplyExternalTaskSelection(view: TaskViewHost): boolean {
	return !hasLiveEditor(view.editingKind);
}

/** 渲染前：落选中意图（不 focus、不 beginEdit；多选让位于新单选）。 */
export function applyExternalTaskSelection(
	view: TaskViewHost,
	line: number,
): void {
	view.cancelPendingDelete(false);
	clearMultiSelection(view);
	view.selectedLine = line;
}

/**
 * 渲染后校验：新卡确实渲染出来才算成功（`syncSelectionClass` 已补 `.is-selected`）；
 * 不可见则撤掉其「第一张可见卡」兜底，恢复原选中（原卡也不可见 → `null`）。
 */
export function finalizeExternalTaskSelection(
	view: TaskViewHost,
	line: number,
	prevSelectedLine: number | null,
): void {
	const cardEl = queryCard(view, line);
	if (cardEl) {
		cardEl.addClass('is-selected');
		view.refreshDeleteButtonVisibility();
		// 可选体验项：不抢焦点地把新任务滚进视口（`scrollCardIntoView` 只 scrollIntoView）。
		view.scrollCardIntoView(cardEl);
		return;
	}
	const fallbackLine = view.selectedLine;
	if (fallbackLine !== null && fallbackLine !== line) {
		queryCard(view, fallbackLine)?.removeClass('is-selected');
	}
	const prevCard =
		prevSelectedLine === null ? null : queryCard(view, prevSelectedLine);
	if (prevCard && isCardInZoomedSection(view, prevCard)) {
		view.selectedLine = prevSelectedLine;
		prevCard.addClass('is-selected');
	} else {
		view.selectedLine = null;
	}
	view.refreshDeleteButtonVisibility();
}
