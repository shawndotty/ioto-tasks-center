import { parseLinktext, Platform } from 'obsidian';

import {
	captureCardSnapshots,
	prepareSwapTransition,
} from './list-transition';
import {
	captureIotoTaskScroll,
	restoreIotoTaskScroll,
	IOTO_TASK_CARD_SELECTOR,
	IOTO_TASK_SCROLL_SELECTOR,
} from './ioto-task-scroll';
import { renderTaskNote, getSectionStateKey } from './render-note';
import { parseSections } from '../../tasks-center/note-structure';
import { canCreateTemplateFromLines } from '../../tasks-center/entry-template-from-entry';
import { buildCardDragController } from './task-view-card-drag';
import { buildSectionDragController } from './task-view-section-drag';
import type { TaskNoteEditing, TaskNoteLinks } from './render-note-types';
import { toExternalOpenUrl } from './external-link-url';
import { collectCardLines, pickEdgeLine } from './card-navigation';
import { resolveMultiMembers } from './task-view-multi-selection';
import { attachMarqueeSelection } from './task-view-marquee';
import { attachNoteContextMenu } from './task-view-note-context-menu';
import {
	EDIT_ITEM_CONTROLS_COMMAND_ID,
	INSERT_OUTGOING_LINK_COMMAND_ID,
	INSERT_PROJECT_NOTE_COMMAND_ID,
} from './task-view-constants';
import { queryCard } from './task-view-helpers';
import { resolvePolishCapability } from './task-polish-capability';
import { runTaskPolish } from './task-polish-runner';
import { isPolishRunningFor } from './task-polish-status';
import {
	IOTO_TASK_VIEW_HOVER_SOURCE_ID,
	type TaskHoverPreviewPayload,
} from '../task-hover-preview';
import type { TaskViewHost } from './task-view-host';
import {
	hasLiveEditor,
	keepVisibleCardLine,
} from './task-view-editing-state';
import {
	isCardInZoomedSection,
	restoreSectionZoom,
} from './task-view-section-zoom';
import { persistSectionFolds } from './task-view-section-fold';
import {
	setLeafToTaskView,
	shouldOpenTaskFileInTaskView,
} from './task-file-link-open';

/**
 * 视图级渲染主入口：重建列表容器，保留常驻外壳，处理动画 / 选中回填 / 命令就绪补偿。
 */
export function renderNote(
	view: TaskViewHost,
	data: string,
	options?: {
		skipAnchorRestore?: boolean;
		animateRecentSwap?: boolean;
		/** 搜索结果集与滚动锚点无关：置顶（跳过「捕获-恢复」） */
		resetScroll?: boolean;
	},
): void {
	// 整树重建会摘掉正在拖拽的手柄：先就地收尸（ghost / 落点线 / 类名 / 捕获），
	// 否则 state 卡在 dragging=true，只能 Esc 或刷新（[[Research-20261017-112730]] §四）。
	view.cancelActiveDrag?.();
	// 标题输入框随整树重建必定失效：若不清字段，`hasLiveEditor` 会永远为真，
	// 外部重读被永久挡住（[[Plan-20261019-122509]] §2.4）。
	view.destroySectionTitleEditor();
	if (view.isRendering) {
		return;
	}

	view.isRendering = true;
	// 新一次渲染立即作废上一场进出场动画（避免叠影）：`bodyEl.empty()` 会顺带
	// 销毁旧浮层，但异步 rAF 回调仍需令牌作废（[[Plan-20261005-150106]] §2.4）。
	view.cancelListTransition();
	try {
		// 整树重建会连遮罩一起清掉：先置空 pending 状态，避免旧行号悬空误删
		//（[[Plan-20261005-141853]] 坑 B）。幂等，无 pending 时为 no-op。
		view.cancelPendingDelete(false);
		// 兼容「setViewData 先于 onOpen」/ 外壳被清空的时序：缺失时补建。
		if (!view.bodyEl?.isConnected) {
			view.buildToolbar();
		}

		// 过滤开关以 frontmatter 为唯一真源：每次重绘都重读（多视图 / 外部改动自动对齐）。
		view.reloadFilters();
		view.refreshToolbarState();

		// 重绘会新建滚动容器（render-note.ts:60），scrollTop 会归零；
		// 先捕获、render 之后恢复，保证结构性变更（回车新建 / 折叠 Section / 冲突回滚）
		// 不把用户看到的视口位置丢掉（[[Plan-20261003-094145]] §5.2）。
		const snapshot = options?.resetScroll
			? null
			: captureIotoTaskScroll(view.contentEl);

		// 进出场动效门控：只对「①③ 单任务增删」放行（residual 重建保持即时）。
		// 必须在 `empty()` 前采旧集——旧卡节点会被 empty() 摘除，但引用仍在内存。
		const animate =
			options?.animateRecentSwap === true &&
			view.filters.recentOnly &&
			// 放大态下同 Section 其余卡是 `display: none`（`.is-zoom-hidden`），
			// 此态采几何会把隐藏卡量成 0×0，退出的卡被搬到视口原点、以 0 宽渲染成
			// 竖排文字闪现（[[Research-20261008-191548]]）。放大期间不动画。
			view.zoomLine === null &&
			!prefersReducedMotion(view);
		const scrollElBefore =
			view.bodyEl?.querySelector<HTMLElement>(
				IOTO_TASK_SCROLL_SELECTOR,
			) ?? null;
		const oldSnapshots =
			animate && scrollElBefore
				? captureCardSnapshots(scrollElBefore, IOTO_TASK_CARD_SELECTOR)
				: [];

		// 只重建列表容器，控制栏外壳常驻（批次 A）。
		view.bodyEl?.empty();
		renderTaskNote({
			app: view.app,
			containerEl: view.bodyEl ?? view.contentEl,
			content: data,
			sourcePath: view.file?.path ?? '',
			component: view,
			collapsedSections: view.collapsedSections,
			onToggleSection: (startLine) => {
				// 闭包里的渲染期 key 会在改名后失效 → 每次按当前 data 实时解析
				const section = parseSections(view.data).find(
					(s) => s.startLine === startLine && s.level > 0,
				);
				if (!section) {
					return;
				}
				const key = getSectionStateKey(section);
				if (view.collapsedSections.has(key)) {
					view.collapsedSections.delete(key);
				} else {
					view.collapsedSections.add(key);
				}
				// 折叠态跨会话留存：改了集合就落盘（[[Plan-20261023-062616]] S5）。
				persistSectionFolds(view);
				view.renderNote(view.data);
			},
			editing: buildEditingController(view),
			// Section 拖拽手柄：只读不挂；「只显示任务」态 roots 是过滤子集，
			// 跨隐藏块排序不可预测，同口径不挂（与底部「新增 Section」加号一致）。
			sectionDrag:
				view.supportsInlineEdit() && !view.filters.onlyTaskBlocks
					? buildSectionDragController(view)
					: undefined,
			// 卡片拖拽手柄：「只显示任务」不隐藏任何任务卡（只滤掉无任务的顶层节），
			// 握把照挂（[[Research-20261101-114007]] §三 / [[Plan-20261101-132207]]）；
			// 其余过滤档会让被拖的卡或落点不可见，仍不挂；放大 / 只看本节由手势
			// 开始时 gate。
			cardDrag:
				view.supportsInlineEdit() &&
				!view.filters.onlyPending &&
				!view.filters.recentOnly &&
				view.searchQuery.trim().length === 0
					? buildCardDragController(view)
					: undefined,
			links: buildLinkController(view),
			filters: view.filters,
			recentTaskCount: view.recentTaskCountProvider(),
			searchQuery: view.searchQuery,
			continuationFold: view.getContinuationFold(),
			hierarchyFold: view.getSubtaskFold(),
		});
		// 空白框选（[[Plan-20261101-054951]] §四.5a）：挂在渲染层之后而不是
		// `render-note.ts`——那一层是纯渲染层（只拿 `TaskNoteEditing`，拿不到 view）。
		// 仍是「每次重建重新挂、旧监听随 DOM 一起丢弃」，并复用文件里已有的
		// `IOTO_TASK_SCROLL_SELECTOR` 查询口径，不给渲染层契约加字段。
		// 移动端不挂（Q4：触摸拖动已是滚动语义，且没有修饰键）。
		const marqueeScrollEl = view.bodyEl?.querySelector<HTMLElement>(
			IOTO_TASK_SCROLL_SELECTOR,
		);
		if (marqueeScrollEl && !Platform.isMobile) {
			attachMarqueeSelection(marqueeScrollEl, view);
			// 空白处右键 = 笔记级菜单（[[Plan-20261103-103716]] §四.C1）：
			// 同款「每次重建重新挂、旧监听随 DOM 丢弃」，不新增查询、不改渲染层契约。
			attachNoteContextMenu(marqueeScrollEl, view);
		}
		// 「只看本节」回填必须早于滚动快照恢复：`captureIotoTaskScroll` 的锚点是
		// 「第一张底边越过视口顶的卡」，先上 `.is-section-zoomed` 才能让快照与
		// 「单节」布局一致（[[Research-20261019-131228]] §4.5）。
		restoreSectionZoom(view);
		if (snapshot) {
			restoreIotoTaskScroll(view.contentEl, snapshot, {
				skipAnchor: options?.skipAnchorRestore ?? false,
			});
		} else {
			// 搜索应用 / 清空：结果集与锚点无关，直接归顶。
			const scrollEl = view.bodyEl?.querySelector<HTMLElement>(
				IOTO_TASK_SCROLL_SELECTOR,
			);
			if (scrollEl) {
				scrollEl.scrollTop = 0;
			}
		}
		// 回填选中类：整树重建后 `selectedLine` 仍在，但不 `focus()`——
		// `renderNote` 也会被后台 `reloadFromVault` 触发，抢焦点会打断用户输入
		// （[[Plan-20261003-194909]] §5.1f）。
		syncSelectionClass(view);
		// 放大态跨重绘回填（[[Discuss-20261008-171512]] 方案 A 步骤 1/2）：
		// `zoomLine` 是内存真源，整树重建后须与选中态同口径回填，否则放大视觉丢失、
		// 与 `zoomLine` 错位（图标说放大、界面没放大）。
		view.restoreZoom();
		// 整树重建后重算删除按钮显隐（落点 A 在 `bodyEl.empty()` 之前、DOM 还是旧的，§4.4 坑 B）。
		view.refreshDeleteButtonVisibility();
		// 结果集变化后同步定位按钮可用态（无命中 → 两个按钮 disabled）。
		view.refreshSearchNavState();

		// 选中态稳定后启动动画（[[Plan-20261005-150106]] 坑 7）。
		// [[Plan-20261005-152203]] §3.2：改为「同步 prepare + 双 rAF play」——
		// prepare 在 renderNote 返回前定格起点态，浏览器绘制新列表的第一帧即起点态，
		// 不再先闪最终态再跳回起点；play 延到双 rAF（等布局 + 异步落字稳定）后起播。
		if (animate && oldSnapshots.length > 0) {
			const scrollEl = view.bodyEl?.querySelector<HTMLElement>(
				IOTO_TASK_SCROLL_SELECTOR,
			);
			if (scrollEl) {
				const plan = prepareSwapTransition({
					scrollEl,
					oldSnapshots,
					newSnapshots: captureCardSnapshots(
						scrollEl,
						IOTO_TASK_CARD_SELECTOR,
					),
					reducedMotion: false,
				});
				if (plan) {
					const token = ++view.listTransitionToken;
					view.listTransitionCleanup = () => plan.cancel();
					scheduleListPlay(view, () => {
						if (
							token !== view.listTransitionToken ||
							!scrollEl.isConnected
						) {
							plan.cancel();
							return;
						}
						plan.play();
					});
				}
			}
		}
	} finally {
		view.isRendering = false;
	}

	// 命令就绪补偿：本次渲染若因 ioto-settings 命令尚未注册而漏建卡片动作按钮，
	// 挂一趟短轮询，命令出现后补建；命令已齐则幂等 no-op（[[Research-20261008-122828]] 方案 A）。
	view.awaitCommandReadiness();
}

/**
 * 双 `requestAnimationFrame` 后执行 `callback`（等布局 + 异步
 * `MarkdownRenderer` 落字稳定再起播）。起点态已由 `prepareSwapTransition`
 * 同步定格，因此等待期间用户看到的是「起点态」而非最终态。
 */
export function scheduleListPlay(
	view: TaskViewHost,
	callback: () => void,
): void {
	const raf = (cb: FrameRequestCallback): number =>
		window.requestAnimationFrame(cb);
	raf(() => raf(callback));
}

/** 立即作废并收尾上一场进出场动画（幂等；无动画时为 no-op）。 */
export function cancelListTransition(view: TaskViewHost): void {
	view.listTransitionToken += 1;
	view.listTransitionCleanup?.();
	view.listTransitionCleanup = null;
}

/** 系统「减弱动态效果」偏好：JS 侧预判（CSS 侧另有兜底）。 */
export function prefersReducedMotion(view: TaskViewHost): boolean {
	return (
		window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ===
		true
	);
}

/**
 * 只按 `selectedLine` + 多选成员回填 `.is-selected`，不抢焦点。
 * 过滤 / 折叠后选中卡可能已不在 DOM（[[Plan-20261004-110845]] §5.5）：
 * 退化为「第一张可见卡」或 `null`，避免悬空选中。
 *
 * 方案 A（[[Discuss-20261008-173935]]）：放大态恒为单卡编辑面，`zoomLine` 非空时
 * 整体跳过——内部 `selectedLine` 仍保留（AI 条目来源需要），但不再回填可见选中类。
 *
 * 多选（[[Plan-20261101-054951]] §四.3c）：锚点先落定（含既有兜底），**再**按
 * 锚点快照回填成员类——兜底一改锚点，`multiAnchor` 就对不上，集合自动作废。
 */
export function syncSelectionClass(view: TaskViewHost): void {
	const anchor = view.selectedLine;
	if (anchor === null) {
		return;
	}
	if (view.zoomLine !== null) {
		return;
	}

	const cardEl = queryCard(view, anchor);
	// 「只看本节」态下，聚焦节之外的卡虽仍在 DOM 里，但被 `display: none` 隐藏：
	// 加类也看不见，改走下面的「第一张可见卡」兜底（防御外部状态把选中落到隐藏卡）。
	if (cardEl && isCardInZoomedSection(view, cardEl)) {
		cardEl.addClass('is-selected');
	} else {
		const fallback = pickEdgeLine(collectCardLines(view.contentEl), 'first');
		view.selectedLine = fallback;
		if (fallback !== null) {
			queryCard(view, fallback)?.addClass('is-selected');
		}
	}

	// 成员回填：不变量按「锚点快照」判定，stale 成员只留在内存、不参与绘制。
	const members = resolveMultiMembers(
		view.selectedLine,
		view.multiAnchor,
		view.multiLines,
	);
	// 锚点描边（[[Plan-20261101-073024]] §四.4a）：判据用**回填后的** `members`，
	// 不是裸 `view.multiLines`——兜底改锚点时集合已作废，用裸集合会画出
	// 「没有成员的描边」。与 `.is-selected` 同约定：别处只加不摘，摘类由
	// `commit` / `clear` / 整树重建负责。
	const anchorCardEl =
		view.selectedLine === null ? null : queryCard(view, view.selectedLine);
	if (members.length > 0) {
		anchorCardEl?.addClass('is-selection-anchor');
	} else {
		anchorCardEl?.removeClass('is-selection-anchor');
	}
	for (const line of members) {
		queryCard(view, line)?.addClass('is-selected');
	}
}

/** 外部 vault.modify 触发重读重绘；编辑期间由 `hasLiveEditor` 抑制。 */
export async function reloadFromVault(view: TaskViewHost): Promise<void> {
	const file = view.file;
	if (!file) {
		return;
	}

	// 编辑期间忽略外部写入，避免编辑器被重绘冲掉（只挡重绘，不挡写盘）。
	// 🔴 判据走 `editingKind` 真源：`beginEdit` 里「行号已置、handle 未置」的窗口
	// 也算编辑态，必须继续挡（任务视图侧 A1）。
	if (hasLiveEditor(view.editingKind)) {
		return;
	}

	const content = await view.app.vault.cachedRead(file);
	if (content === view.lastLoadedText) {
		return;
	}

	view.data = content;
	view.lastLoadedText = content;
	view.renderNote(content);
}

/**
 * 卡片动作区编辑控制器（渲染层通过回调调用）。读实时 `view.xxx` 值；
 * 各 ioto-settings 命令按钮仅在「支持内联编辑」+「该命令已注册」时独立注入。
 */
export function buildEditingController(view: TaskViewHost): TaskNoteEditing {
	// 箭头函数读实时值，供下面的 getter 转发（不写 `const self = this`）
	const readSelected = (): number | null => view.selectedLine;
	const readDeletePending = (): boolean => view.pendingDeleteLine !== null;
	// 🔴 对象字面量里的 `this` 指向对象本身，故必须走箭头读取器。
	// 渲染层只拿「要无条件保留的卡片行号」，不自己判编辑器种类（真源在 editing-state）。
	const readKeepVisibleLine = (): number | null => keepVisibleCardLine(view);
	const readZoomLine = (): number | null => view.zoomLine;
	const readSectionZoomLine = (): number | null => view.sectionZoomLine;
	const readPrimarySectionLine = (): number | null => view.primarySectionLine;
	// 卡片动作区按钮：仅在「支持内联编辑」且「目标命令已注册」时才注入，
	// 缺省即渲染层隐藏按钮（Q5：只读 / ioto-settings 未启用 → 隐藏）。
	const inlineEdit = view.supportsInlineEdit();
	const canInsertLink = view.canDispatch(INSERT_OUTGOING_LINK_COMMAND_ID);
	const canInsertProjectNote = view.canDispatch(INSERT_PROJECT_NOTE_COMMAND_ID);
	const canEditControls = view.canDispatch(EDIT_ITEM_CONTROLS_COMMAND_ID);
	// 润色走跨插件委托（ioto-settings 的 API 通道）：探测一次，能力缺失即隐藏按钮。
	const polishCapability = resolvePolishCapability(view.app);
	return {
		enabled: inlineEdit,
		// 🔴 必须是 getter：渲染层在 click / keydown 闭包里读实时值，
		// 建成普通属性会捕获构建那一刻的旧值，「第二次点击进编辑」就判不出来了。
		get selectedLine() {
			return readSelected();
		},
		select: (line) => {
			view.select(line);
		},
		// 选择态删除入口改语义分派：首按进确认态，同一行再次触发才真删
		//（[[Plan-20261005-141853]] 步骤 2）。确认按钮 / 二次 Delete 都走这里。
		delete: (line) => {
			void view.requestDelete(line);
		},
		// 取消按钮 / Esc 调用；无 pending 时幂等 no-op。
		cancelDelete: () => {
			view.cancelPendingDelete();
		},
		// 🔴 必须是 getter：渲染层在 keydown 闭包里读实时值（同 selectedLine）。
		get deletePending() {
			return readDeletePending();
		},
		// 🔴 必须是 getter：关键词过滤读实时值，供「编辑中的卡无条件保留」兜底。
		get keepVisibleLine() {
			return readKeepVisibleLine();
		},
		get zoomLine() {
			return readZoomLine();
		},
		// 🔴 同样是 getter：切换「只看本节」是纯 DOM 开关，不重建动作区，
		// 按钮闭包必须读实时值（同 `zoomLine`）。
		get sectionZoomLine() {
			return readSectionZoomLine();
		},
		// 同上：标记态切换后不重建动作区，flag 按钮必须读实时值。
		get primarySectionLine() {
			return readPrimarySectionLine();
		},
		// 多选（[[Plan-20261101-054951]] §四.3c）：同样必须是 getter / 箭头，
		// 渲染层在 click / keydown 闭包里读实时值。
		get multiCount() {
			return view.activeMultiCount();
		},
		isMultiSelected: (line: number) => view.isMultiSelected(line),
		toggleMulti: (line: number) => {
			view.toggleMulti(line);
		},
		extendMulti: (line: number) => view.extendMulti(line),
		deleteMulti: () => {
			void view.deleteMultiSelected();
		},
		collapseMulti: () => {
			view.collapseMulti();
		},
		beginEdit: (line, caretOffset, point) => {
			void view.beginEdit(line, caretOffset, point);
		},
		beginContinuationEdit: (line, point) => {
			void view.beginContinuationEdit(line, point);
		},
		insertSibling: (line) => {
			void view.insertSibling(line);
		},
		indent: (line, delta) => {
			void view.indentSelected(line, delta);
		},
		toggleTask: (line, cardEl) => {
			void view.toggleTask(line, cardEl);
		},
		// 🔴 派发前**不** commitEdit：两个命令都依赖「命令同步段仍处编辑态」
		// （出链读 activeEditor?.editor，条目控制走 item-control-bridge 的
		// getItemControlHost，要求 editingLine / editingHandle 存活）。
		// 按钮已由 embedded-editor 捕获阶段保焦，命令可直接派发。
		...(inlineEdit && canInsertLink
			? {
					insertOutgoingLink: () =>
						view.dispatchCommand(INSERT_OUTGOING_LINK_COMMAND_ID),
				}
			: {}),
		// 与出链同构：派发前不 commitEdit（命令读 activeEditor?.editor 与 getActiveFile()，
		// 需内联编辑态存活；按钮已由 embedded-editor 捕获阶段保焦）。
		// 各按钮独立按自身命令 canDispatch 判定：旧版 ioto-settings 缺该命令时按钮隐藏。
		...(inlineEdit && canInsertProjectNote
			? {
					insertProjectNote: () =>
						view.dispatchCommand(INSERT_PROJECT_NOTE_COMMAND_ID),
				}
			: {}),
		...(inlineEdit && canEditControls
			? {
					editItemControls: () =>
						view.dispatchCommand(EDIT_ITEM_CONTROLS_COMMAND_ID),
				}
			: {}),
		...(inlineEdit && polishCapability
			? {
					polishDescription: (line: number) => {
						runTaskPolish(view, line);
					},
				}
			: {}),
		...(inlineEdit
			? {
					// 润色状态条：闭包读视图实时状态，构建时快照会让状态条永远停在首帧。
					polishStatus: (line: number, taskKey: string) =>
						isPolishRunningFor(view, line, taskKey),
					toggleZoom: (line: number) => {
						view.toggleZoomCard(line);
					},
					// 右键菜单的 pin / repeat：显式行号集合，不读 selectedLine。
					setTasksPin: (lines, pinned) => {
						void view.setTasksPin(lines, pinned);
					},
					setTasksRepeat: (lines, repeated) => {
						void view.setTasksRepeat(lines, repeated);
					},
					// 右键菜单的「标记为完成」：只在多选出现，一次原子写。
					markTasksDone: (lines) => {
						void view.markTasksDone(lines);
					},
					// 右键菜单的「创建任务副本」：整块复制，副本落在各自块尾。
					duplicateTasks: (lines) => {
						void view.duplicateTasks(lines);
					},
					// 右键菜单「基于交付物使用条目模板」：会写笔记正文，必须在可写门禁内。
					createTaskFromDeliverable: (lines) => {
						void view.createTaskFromDeliverable(lines);
					},
					// 右键菜单的「移动到…」：打开任务文件选择器，选中后走跨文件搬运。
					moveTasksToFile: (lines) => {
						view.promptMoveTasksToFile(lines);
					},
					// 右键菜单的「删除」：>1 走多选批量、=1 走卡内删除遮罩。
					deleteCards: (lines) => {
						dispatchDeleteCards(view, lines);
					},
					focusZoomEditor: (line: number, point) => {
						view.focusZoomEditor(line, point);
					},
					// 「只看本节」：布局层聚焦，可编辑 / 可选中 / 可搜索。
					toggleSectionZoom: (startLine: number) => {
						view.toggleSectionZoom(startLine);
					},
					// 供放大按钮自身的 Esc 局部路径调用。
					exitSectionZoom: () => {
						view.exitSectionZoom();
					},
					// 主任务区标记：二态切换（写 / 删 frontmatter 键 + 整树重绘）。
					togglePrimarySection: (startLine: number) => {
						void view.togglePrimarySection(startLine);
					},
					editSection: (startLine: number, point) => {
						void view.beginSectionEdit(startLine, point);
					},
					// 标题独立编辑：双击标题 / 点右缘铅笔（不重绘、单行写回）。
					editSectionTitle: (startLine: number) => {
						void view.beginSectionTitleEdit(startLine);
					},
					// 整节删除：确认 → 写盘 → 行号迁移 → 重绘都在 deleteSection 内。
					deleteSection: (startLine: number, title: string) => {
						void view.deleteSection(startLine, title);
					},
					// 关闭 = 保存退出：commitSectionEdit 天然幂等（handle 空则早退），
					// 无论编辑器 blur 是否抢先提交都不会出错（[[Plan-20261010-090233]] §五）。
					closeSection: () => {
						void view.commitSectionEdit();
					},
					// 底部「新增 Section」加号：写盘 + 重绘 + 进入新节编辑都在 addSection 内。
					addSection: () => {
						void view.addSection();
					},
				}
			: {}),
		// 🔴 必须在 `...(inlineEdit ? {...} : {})` **之外**：本操作只写插件设置、
		// 不改笔记正文，只读态也要可用（决策 #4）；放进门内会让菜单项按缺省置灰。
		createTemplateFromEntry: (lines) => {
			void view.createEntryTemplateFromEntry(lines);
		},
		// 多选层级门禁：与命令层共用同一纯函数，菜单构造时用实时 view.data 判亮灰。
		canCreateTemplateFromEntry: (lines) =>
			canCreateTemplateFromLines(view.data, lines),
	};
}

/**
 * 右键菜单「删除」的分派：=1 走卡内删除遮罩的既有链路，>1 走多选批量。
 *
 * 🔴 批量前先把状态与 DOM 目标集合对齐：`deleteMultiSelected` 读的是 `multiLines`，
 * 而过滤开关切换后可能残留已不渲染的成员（C8 的绕行口径）。这里以可见目标集合
 * 为准重写一次，`< 2` 守卫在分派正确时不会命中。
 */
function dispatchDeleteCards(
	view: TaskViewHost,
	lines: readonly number[],
): void {
	if (lines.length === 0) {
		return;
	}
	const anchor = lines[0];
	if (anchor === undefined) {
		return;
	}
	if (lines.length === 1) {
		void view.requestDelete(anchor);
		return;
	}
	view.setMultiSelection(anchor, lines.slice(1));
	void view.deleteMultiSelected();
}

/**
 * 卡片正文 / Section markdown 里双链的接管方。
 *
 * 渲染层只产 HTML，点击与 hover 是视图自己的职责
 * （[[Research-20261004-001616]] §四）。
 *
 * 任务笔记之间的互跳默认留在任务视图里（[[Plan-20261025-103944]] §二）：
 * 否则点一下就把当前卡片树换成 Markdown，等于把用户赶出了任务视图。
 */
export function buildLinkController(view: TaskViewHost): TaskNoteLinks {
	return {
		open: (linktext, newLeaf) => {
			const sourcePath = view.file?.path ?? '';
			void (async () => {
				// 原地换视图会 onUnloadFile 掉本视图（含放大态编辑器）：
				// 两条落盘通路都走一遍才不丢未提交文字。`commitEdit()` 只覆盖卡片
				// 正文编辑，续行 / Section / Section 标题 / 放大态都不管，故不用它
				// （`task-view-routing.ts:120-121` 的切换路径同款）。
				await view.flushInlineEdits();
				await view.flushZoomEdit();

				const policy = view.taskFileLinkPolicyProvider();
				// 🔴 必须先把 subpath 切掉再解析：整串丢给
				// `getFirstLinkpathDest` 时带 `#标题` 的链接会返回 null。
				const { path, subpath } = parseLinktext(linktext);
				const target = view.app.metadataCache.getFirstLinkpathDest(
					path,
					sourcePath,
				);
				if (
					target !== null &&
					shouldOpenTaskFileInTaskView({
						mode: policy.mode,
						subpath,
						target,
						tasksRootPath: policy.tasksRootPath,
					})
				) {
					// 普通点击必须是宿主自己那一片叶子：`getLeaf(false)` 走
					// `getUnpinnedLeaf()`，叶子被 pin 时会落到另一片。
					const leaf = newLeaf
						? view.app.workspace.getLeaf(newLeaf)
						: view.leaf;
					await setLeafToTaskView(leaf, target.path);
					return;
				}

				// 其余一律原样交还核心：带锚点的、非任务笔记、未解析（核心会
				// 自动建文件）以及 `markdown` 设置，行为与改动前完全一致。
				await view.app.workspace.openLinkText(
					linktext,
					sourcePath,
					// 核心同款叶子类型：'tab' / 'split' / 'window'，或 false = 当前叶子
					newLeaf,
				);
			})();
		},
		openExternal: (href) => {
			// 先做跨平台路径归一化：把 Windows 裸盘符路径 C:\… 补成合法 file:// URL，
			// 使主进程命中 file: 分支（shell.openPath），与 macOS 等势。
			// 正常 URL（http/https/file/obsidian…）原样透传（[[Research-20261012-190837]] §五）。
			window.open(toExternalOpenUrl(href));
		},
		hover: (event, linktext, targetEl) => {
			view.app.workspace.trigger('hover-link', {
				event,
				source: IOTO_TASK_VIEW_HOVER_SOURCE_ID,
				hoverParent: view.hoverPreviewParent,
				targetEl,
				linktext,
				sourcePath: view.file?.path ?? '',
			} satisfies TaskHoverPreviewPayload);
		},
	};
}
