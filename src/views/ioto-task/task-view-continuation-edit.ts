import type { EditorView } from '@codemirror/view';
import { Notice } from 'obsidian';

import { t } from '../../lang/helpter';
import {
	continuationIndentForTaskLine,
	dedentLines,
	indentContinuationLines,
	isTaskContinuationLine,
	parentIndentLevelOfTaskLine,
	shouldDelegateContinuationEnter,
} from '../../tasks-center/note-structure';
import type { EntryTemplateKeySpec } from '../../tasks-center/task-entry-template-command';
import {
	commitTaskContinuation,
	commitTaskLineAction,
	type CommitOutcome,
} from './commit-task-line';
import {
	applyCaretPoint,
	caretAlignTargetTop,
	computeBlockAlignDelta,
} from './click-caret';
import { mountEmbeddedEditor } from './embedded-editor';
import type { EmbeddedEditorHandle } from './embedded-editor';
import {
	CONTINUATION_COLLAPSED_CLASS,
	continuationFoldKey,
} from './continuation-fold';
import { forgetContinuationFold } from './task-view-continuation-fold';
import type { TaskViewHost } from './task-view-host';
import type { EditCaretPoint } from './render-note-types';

/** 正在进行的隐藏期双缓冲过渡（供 teardown 在外部切换 / 销毁时立即清理）。 */
let activeBufferedTransition: {
	handle: EmbeddedEditorHandle;
	cancel: () => void;
} | null = null;

/**
 * 过渡期实例级 `scrollTop` 访问器锁（[[Report-20261222-135937]] §2.1 /
 * [[Plan-20261222-141423]] §3.3）：在 `scrollEl` 实例上遮蔽原型访问器，getter 恒返回
 * `lockedTop`、setter 吞掉写入，阻断 CM 挂载 / 测量期的 `scrollIntoView` 写外层滚动；
 * `unlock()` 幂等还原。另保留原型读写器，供收敛环校验并恢复原生滚动 / 锚定偏移。
 */
function installScrollTopLock(
	scrollEl: HTMLElement,
	lockedTop: number,
): {
	unlock: () => void;
	restoreReal: () => void;
} | null {
	try {
		const proto = Object.getOwnPropertyDescriptor(
			Element.prototype,
			'scrollTop',
		);
		if (!proto || typeof proto.get !== 'function' || !proto.configurable) {
			return null;
		}
		const realGet = proto.get.bind(scrollEl);
		const realSet =
			typeof proto.set === 'function' ? proto.set.bind(scrollEl) : null;
		Object.defineProperty(scrollEl, 'scrollTop', {
			configurable: true,
			get: () => lockedTop,
			set: () => {
				/* 过渡期吞掉写入：预览保持静止 */
			},
		});
		let unlocked = false;
		return {
			unlock: () => {
				if (unlocked) {
					return;
				}
				unlocked = true;
				try {
					delete (scrollEl as unknown as { scrollTop?: number })
						.scrollTop;
				} catch {
					/* ignore */
				}
			},
			restoreReal: () => {
				try {
					const real = Number(realGet());
					if (
						Number.isFinite(real) &&
						Math.abs(real - lockedTop) > 0.5
					) {
						realSet?.(lockedTop);
					}
				} catch {
					/* ignore */
				}
			},
		};
	} catch {
		return null;
	}
}

/**
 * 光标可见性看守（兜底链）：初始化后的 CM 高度表测量会把行位置再推一次（实测第 2 帧），
 * 因此连续观察若干帧——光标出视口即用 `scrollIntoView: true` 拉回；
 * 连续 12 帧稳定在视口内或编辑态已切换即停止。
 * 仅在无 `blockTop` 或块顶边收敛环异常时启动。
 */
function scheduleCaretVisibilityGuard(
	view: TaskViewHost,
	handle: EmbeddedEditorHandle,
	hostEl: HTMLElement,
	point: EditCaretPoint,
	scrollEl: HTMLElement | null,
): void {
	if (typeof window === 'undefined' || !window.requestAnimationFrame) {
		return;
	}
	let frames = 0;
	let stableFrames = 0;
	const tick = () => {
		if (view.continuationHandle !== handle) {
			return;
		}
		frames += 1;
		if (isCaretInViewport(handle, scrollEl)) {
			stableFrames += 1;
			if (stableFrames >= 12) {
				return;
			}
		} else {
			stableFrames = 0;
			applyCaretPoint(handle, hostEl, point, {
				scrollIntoView: true,
			});
		}
		if (frames < 90) {
			window.requestAnimationFrame(tick);
		}
	};
	window.requestAnimationFrame(tick);
}

/** 光标当前是否完整落在滚动容器视口内（拿不到编辑器 / 坐标时按可见处理）。 */
function isCaretInViewport(
	handle: EmbeddedEditorHandle,
	scrollEl: HTMLElement | null,
): boolean {
	if (!scrollEl) {
		return true;
	}
	try {
		const cm = handle.getEditorView();
		if (!cm) {
			return true;
		}
		const coords = cm.coordsAtPos(cm.state.selection.main.head);
		if (!coords) {
			return true;
		}
		const rect = scrollEl.getBoundingClientRect();
		return coords.top >= rect.top && coords.bottom <= rect.bottom;
	} catch {
		return true;
	}
}

/**
 * 让光标屏幕位置对齐到点击处（兜底对齐）：用 `coordsAtPos` 读当前光标 y，与落点相对
 * `hostEl` 内容盒的 y 比较，差值回写外滚容器 `scrollTop`（[[Plan-20261222-100809]] §3.1）。
 * 仅在无 `blockTop` 或块顶边收敛环异常时使用。
 */
function alignCaretToClickPoint(
	handle: EmbeddedEditorHandle,
	hostEl: HTMLElement,
	point: EditCaretPoint,
	scrollEl: HTMLElement | null,
): void {
	if (!scrollEl) {
		return;
	}
	try {
		const cm = handle.getEditorView();
		if (!cm) {
			return;
		}
		const head = cm.state.selection.main.head;
		const coords = cm.coordsAtPos(head);
		if (!coords) {
			return;
		}
		const rect = hostEl.getBoundingClientRect();
		const view = hostEl.ownerDocument?.defaultView;
		const paddingTop = view
			? Number.parseFloat(view.getComputedStyle(hostEl).paddingTop) || 0
			: 0;
		const targetTop =
			rect.top + hostEl.clientTop + paddingTop + point.dy;
		const delta = coords.top - targetTop;
		if (Number.isFinite(delta) && Math.abs(delta) > 1) {
			scrollEl.scrollTop += delta;
		}
	} catch {
		/* 忽略：对齐失败不影响已有落点与可见性 */
	}
}

/**
 * 块顶边收敛对齐环（[[Research-20261222-131418]] §3.1 / [[Plan-20261222-132149]] §3.2）：
 * 进入编辑后 CM 的异步测量会把高度表撑大并同步改写外层 `scrollTop`，一次性对齐会被覆盖。
 * 因此逐帧比较 `cm.documentTop + cm.lineBlockAt(head).top` 与「host 内容盒内容顶 +
 * point.blockTop」，偏差 >1px 即修正 `scrollTop`；连续 12 帧稳定 / 90 帧上限 /
 * 用户操作（wheel / pointerdown / keydown）或选区变化 / 切走编辑态即停。
 * 任一步异常或 `delta === null` 时退出收敛环并退回旧对齐 + 可见性看守。
 */
function scheduleCaretBlockAlign(
	view: TaskViewHost,
	handle: EmbeddedEditorHandle,
	hostEl: HTMLElement,
	point: EditCaretPoint,
	scrollEl: HTMLElement,
	initialHead: number,
	scrollTopBefore: number,
): void {
	if (typeof window === 'undefined' || !window.requestAnimationFrame) {
		return;
	}
	const blockTop = point.blockTop;
	if (typeof blockTop !== 'number' || !Number.isFinite(blockTop)) {
		alignCaretToClickPoint(handle, hostEl, point, scrollEl);
		scheduleCaretVisibilityGuard(view, handle, hostEl, point, scrollEl);
		return;
	}
	const doc = hostEl.ownerDocument;
	if (!doc) {
		alignCaretToClickPoint(handle, hostEl, point, scrollEl);
		scheduleCaretVisibilityGuard(view, handle, hostEl, point, scrollEl);
		return;
	}
	// 目标屏幕顶边在启动时锁死：以 `.ioto-task-view__scroll` 滚动内容坐标为基准
	// （blockTop 与滚动容器同基准），减去点击前 scrollTop 即点击块的原预览屏幕 y。
	// 几何门禁实测：卡片位置在预览 / 编辑态间偶发 1px 差，故不依赖 host 内容盒原点；
	// 且目标必须锁死——若每帧用当前 host rect.top 重算，delta 会变成滚动不变量并跑飞。
	let targetTop = Number.NaN;
	try {
		const scrollRect = scrollEl.getBoundingClientRect();
		const win0 = doc.defaultView;
		const scrollPaddingTop = win0
			? Number.parseFloat(win0.getComputedStyle(scrollEl).paddingTop) || 0
			: 0;
		// 滚动容器内容可视顶边在屏幕上的固定 y（不随自身 scrollTop 移动）。
		const scrollContentTop =
			scrollRect.top + scrollEl.clientTop + scrollPaddingTop;
		targetTop =
			caretAlignTargetTop(scrollContentTop, blockTop) - scrollTopBefore;
	} catch {
		targetTop = Number.NaN;
	}
	if (!Number.isFinite(targetTop)) {
		alignCaretToClickPoint(handle, hostEl, point, scrollEl);
		scheduleCaretVisibilityGuard(view, handle, hostEl, point, scrollEl);
		return;
	}
	let frames = 0;
	let stableFrames = 0;
	let rafId = 0;
	let stopped = false;
	const stop = (): void => {
		if (stopped) {
			return;
		}
		stopped = true;
		if (rafId) {
			window.cancelAnimationFrame(rafId);
			rafId = 0;
		}
		doc.removeEventListener('wheel', onUserInput, true);
		doc.removeEventListener('pointerdown', onUserInput, true);
		doc.removeEventListener('keydown', onUserInput, true);
	};
	const onUserInput = (): void => {
		stop();
	};
	/** 异常 / 无法计算时退回旧链路一次，保证光标可见。 */
	const degrade = (): void => {
		stop();
		alignCaretToClickPoint(handle, hostEl, point, scrollEl);
		scheduleCaretVisibilityGuard(view, handle, hostEl, point, scrollEl);
	};
	/**
	 * 单步对齐读取与修正。返回 `false` 表示应降级到旧兜底；
	 * 选区变化 / 收敛完成时自行 `stop()`，返回 `true`。
	 */
	const alignStep = (): boolean => {
		try {
			const cm = handle.getEditorView();
			if (!cm) {
				return false;
			}
			const head = cm.state.selection.main.head;
			if (head !== initialHead) {
				stop();
				return true;
			}
			const block = cm.lineBlockAt(head);
			if (!block) {
				return false;
			}
			const lineScreenTop = cm.documentTop + block.top;
			const delta = computeBlockAlignDelta(lineScreenTop, targetTop);
			if (delta === null) {
				return false;
			}
			if (Math.abs(delta) > 1) {
				scrollEl.scrollTop += delta;
				stableFrames = 0;
			} else {
				stableFrames += 1;
				if (stableFrames >= 12) {
					stop();
				}
			}
			return true;
		} catch {
			return false;
		}
	};
	const tick = (): void => {
		rafId = 0;
		if (stopped) {
			return;
		}
		if (view.continuationHandle !== handle) {
			stop();
			return;
		}
		frames += 1;
		if (!alignStep()) {
			degrade();
			return;
		}
		if (stopped) {
			return;
		}
		if (frames >= 90) {
			stop();
			return;
		}
		rafId = window.requestAnimationFrame(tick);
	};
	doc.addEventListener('wheel', onUserInput, { capture: true, passive: true });
	doc.addEventListener('pointerdown', onUserInput, {
		capture: true,
		passive: true,
	});
	doc.addEventListener('keydown', onUserInput, { capture: true, passive: true });
	// 首帧前同步对齐一次（与旧 alignCaretToClickPoint 同位），降低首帧跳动
	if (!alignStep()) {
		degrade();
		return;
	}
	if (stopped) {
		return;
	}
	rafId = window.requestAnimationFrame(tick);
}

/**
 * 点续行块进入就地多行编辑。
 *
 * - 与标题编辑器互斥：进入前先提交标题 / 其它续行编辑器；
 * - 块范围 = `line + 1` 起连续 `isTaskContinuationLine`；编辑器持有 dedent 后文本；
 * - 提交 / 失焦走 `commitContinuationEdit`，整树重建（续行行数会变，后续卡会漂）。
 */
export async function beginContinuationEdit(
	view: TaskViewHost,
	line: number,
	point?: EditCaretPoint | null,
): Promise<void> {
	if (!view.supportsInlineEdit() || !view.file) {
		new Notice(t('notice.iotoTaskView.inlineEditUnavailable'));
		return;
	}
	if (view.continuationLine === line && view.continuationHandle) {
		return;
	}

	// 切换：先提交另一个编辑器（标题 / 另一条续行 / Section / 节标题），互斥
	await view.commitEdit();
	await view.commitContinuationEdit();
	await view.commitSectionEdit();
	await view.commitSectionTitleEdit();

	const file = view.file;
	if (!file) {
		return;
	}

	// 块范围：line + 1 起连续 isTaskContinuationLine（父缩进 = 任务行缩进）
	const lines = view.data.split('\n');
	const parent = parentIndentLevelOfTaskLine(lines[line] ?? '');
	let end = line + 1;
	while (
		end < lines.length &&
		isTaskContinuationLine(lines[end] ?? '', parent)
	) {
		end += 1;
	}
	if (end === line + 1) {
		return; // 无续行（DOM 与 data 不一致的兜底）
	}
	const originalLines = lines.slice(line + 1, end);

	const cardEl = view.queryCard(line);
	const contEl = cardEl?.querySelector<HTMLElement>(
		'.ioto-task-view__card-continuation',
	);
	if (!contEl) {
		return;
	}

	// 折叠态下进编辑必须先**真展开**：删键（写回视图状态）+ 摘 DOM 类。
	// 只摘类不删键的话，续行提交走整树重建，会按陈旧键重新折回去
	// （[[Plan-20261022-232148]] S4-1）。键与渲染层同源（dedent 后的整段正文）。
	forgetContinuationFold(
		view,
		continuationFoldKey(dedentLines(originalLines.join('\n'))),
	);
	// 记录外滚容器当前位置：挂载编辑器时内容高度变化会触发浏览器滚动锚定，
	// 把 scrollTop 从点击位置拉回顶部；带落点进入编辑时用于恢复视角。
	const scrollEl =
		view.contentEl?.querySelector<HTMLElement>('.ioto-task-view__scroll') ??
		null;
	const scrollTopBefore = scrollEl?.scrollTop ?? null;
	contEl.removeClass(CONTINUATION_COLLAPSED_CLASS);
	// 双缓冲分派（[[Research-20261222-135937]] §3.1 / [[Plan-20261222-141423]] §3.1）：
	// 仅当有落点 + 有限 blockTop + 滚动容器且实例级 scrollTop 锁可安装时，走
	// 「预览静止 + 编辑器隐藏挂载测量 + 同帧原子切换」；其余情况保持旧链路原样。
	const wantBuffered = Boolean(
		point &&
			typeof point.blockTop === 'number' &&
			Number.isFinite(point.blockTop) &&
			scrollEl &&
			scrollTopBefore !== null,
	);
	const scrollLock =
		wantBuffered && scrollEl && scrollTopBefore !== null
			? installScrollTopLock(scrollEl, scrollTopBefore)
			: null;
	const useBuffered = Boolean(scrollLock);
	if (useBuffered) {
		// 阶段 A：只读预览继续可见并占据原文档流高度（不加 is-editing，不触发夹紧）
		contEl.addClass('is-aligning');
	} else {
		contEl.addClass('is-editing');
	}
	// 防御：同一个 .card-continuation 只允许存在一个续行宿主（历史空壳先清掉）
	contEl
		.querySelectorAll(':scope > .ioto-task-view__continuation-editor')
		.forEach((el) => el.remove());
	const hostEl = contEl.createDiv({
		cls: 'ioto-task-view__continuation-editor',
	});
	if (useBuffered) {
		hostEl.addClass('is-aligning');
	}
	view.continuationHostEl = hostEl;

	// 过渡期用户抢跑监听（wheel / pointerdown / keydown）：立即按当前最佳结果完成切换
	// （[[Plan-20261222-141423]] §3.4）。挂载 await 期间只置标志，挂载后立刻完成。
	const bufferedDoc = contEl.ownerDocument;
	let bufferedRushed = false;
	let stopBufferedInputWatch: (() => void) | null = null;
	let completeBuffered: (() => void) | null = null;
	if (useBuffered) {
		const onRush = (): void => {
			bufferedRushed = true;
			if (completeBuffered) {
				completeBuffered();
			}
		};
		bufferedDoc.addEventListener('wheel', onRush, {
			capture: true,
			passive: true,
		});
		bufferedDoc.addEventListener('pointerdown', onRush, {
			capture: true,
			passive: true,
		});
		bufferedDoc.addEventListener('keydown', onRush, {
			capture: true,
			passive: true,
		});
		stopBufferedInputWatch = (): void => {
			bufferedDoc.removeEventListener('wheel', onRush, true);
			bufferedDoc.removeEventListener('pointerdown', onRush, true);
			bufferedDoc.removeEventListener('keydown', onRush, true);
		};
	}

	const handle = await mountEmbeddedEditor({
		app: view.app,
		hostEl,
		component: view,
		file,
		initialValue: dedentLines(originalLines.join('\n')), // 去公共前缀后再编辑
		handlers: {
			// Enter / Shift+Enter 都换行（忽略 shiftKey）
			onEnter: (cm) => view.onContinuationEnter(cm),
			onDeleteEmpty: () => view.onContinuationDeleteEmpty(),
			onIndent: () => false, // Tab 放行给核心（插入缩进），本期不接管
			onEscape: () => view.onContinuationEscape(),
			onKeyAction: (spec, cm) => view.pressContinuationEditorKey(spec, cm),
			shouldDeferBlur: () => view.externalWritebackActive,
			onBlurDeferred: () => {
				view.externalWritebackBlurred = true;
			},
			onBlur: () => {
				if (view.externalWritebackActive) {
					view.externalWritebackBlurred = true;
					return;
				}
				void view.commitContinuationEdit();
			},
			onChange: () => {
				if (view.externalWritebackActive) {
					view.externalWritebackDirty = true;
					return;
				}
				view.autosave.schedule();
			},
		},
	});
	if (!handle) {
		stopBufferedInputWatch?.();
		scrollLock?.unlock();
		contEl.removeClass('is-editing');
		contEl.removeClass('is-aligning');
		hostEl.remove();
		view.continuationHostEl = null;
		new Notice(t('notice.iotoTaskView.inlineEditUnavailable'));
		return;
	}
	// 挂载 await 期间宿主被外部拆除（切走 / 销毁 / 重绘）：清理并退出，不写视图状态
	if (!hostEl.isConnected) {
		stopBufferedInputWatch?.();
		scrollLock?.unlock();
		try {
			handle.destroy();
		} catch {
			/* ignore */
		}
		return;
	}

	view.continuationLine = line;
	view.continuationStartLine = line + 1;
	view.continuationEndLine = end - 1;
	view.continuationOriginalLines = originalLines;
	view.continuationHandle = handle;

	if (
		!useBuffered ||
		!point ||
		!scrollEl ||
		scrollTopBefore === null ||
		!scrollLock
	) {
		// 旧链路（无落点 / 无有限 blockTop / 无滚动容器 / 锁不可用）：原样保留。
		view.applySelection(line); // 卡片高亮 + 清掉旧选中
		handle.focus();
		// Shift 点击点：挂载 + focus 之后应用（逻辑偏移优先、px 兜底）；
		// 有 blockTop 时走逐帧块顶边收敛环，否则保持旧「对齐一次 + 可见性看守」；
		// 失败保留挂载默认末尾落点（[[Plan-20261221-220922]] §3.4、[[Plan-20261222-132149]] §3.2）。
		if (point) {
			// 先恢复点击时的滚动位置，避免浏览器滚动锚定把视角拉走；
			// 再应用落点并收敛到点击位置（[[Plan-20261222-100809]] §3.1）。
			if (scrollEl && scrollTopBefore !== null) {
				scrollEl.scrollTop = scrollTopBefore;
			}
			const applied = applyCaretPoint(handle, hostEl, point);
			if (applied) {
				const blockTop = point.blockTop;
				let initialHead: number | null = null;
				if (
					typeof blockTop === 'number' &&
					Number.isFinite(blockTop) &&
					scrollEl
				) {
					try {
						initialHead =
							handle.getEditorView()?.state.selection.main.head ??
							null;
					} catch {
						initialHead = null;
					}
				}
				if (
					typeof initialHead === 'number' &&
					Number.isFinite(initialHead) &&
					scrollEl
				) {
					scheduleCaretBlockAlign(
						view,
						handle,
						hostEl,
						point,
						scrollEl,
						initialHead,
						scrollTopBefore ?? scrollEl.scrollTop,
					);
				} else {
					// 无 blockTop / 无滚动容器 / 取不到选区：保持旧兜底链路。
					// CM 对未测量行按默认行高估算（列表项带 --list-spacing 时偏低 7.78px/行），
					// 挂载期直接 scrollIntoView 会按估算高度滚偏；先按点击点对齐一次视角，
					// 随后逐帧看守（光标出视口时用 scrollIntoView: true 兜底）。
					alignCaretToClickPoint(handle, hostEl, point, scrollEl);
					scheduleCaretVisibilityGuard(
						view,
						handle,
						hostEl,
						point,
						scrollEl,
					);
				}
			}
		}
		return;
	}

	// ── 双缓冲阶段 B/C（[[Research-20261222-135937]] §3.1 /
	// [[Plan-20261222-141423]] §3.2）────────────────────────────────────
	// 阶段 A 已把预览保持可见定格、宿主绝对定位 + visibility:hidden 挂载在隐藏层。
	// 阶段 B：隐藏期只测量收敛，不写外层 scrollEl.scrollTop；
	// 阶段 C：稳定后同一同步任务内一次性原子切换为对齐好的编辑态。
	const bufferedPoint = point;
	const bufferedScrollTopBefore = scrollTopBefore;
	const lock = scrollLock;
	let stopped = false;
	let rafId = 0;
	let frames = 0;
	let stableFrames = 0;
	let prevFingerprint = '';
	let prevDelta: number | null = null;
	let bestDelta: number | null = null;
	// 隐藏期宿主纵向偏移（px）：绝对定位 + 纵向平移让 CM 的窗口 / 滚动容器可见带
	// 覆盖点击行，否则隐藏宿主内容高度仍停在默认估算、底部落在窗口外时 CM 会直接
	// 跳过测量（`inWindow` 门禁），高度表永远不更新。该偏移只作用于不可见的过渡层，
	// 计算 delta 时减掉它即还原真实位置。
	let shift = 0;
	const setShift = (next: number): void => {
		if (!Number.isFinite(next) || Math.abs(next - shift) <= 0.01) {
			return;
		}
		shift = next;
		hostEl.setCssProps({ top: `${shift}px` });
	};

	const clearAligning = (): void => {
		contEl.removeClass('is-aligning');
		hostEl.removeClass('is-aligning');
	};
	const stopTransition = (): void => {
		if (stopped) {
			return;
		}
		stopped = true;
		if (rafId) {
			window.cancelAnimationFrame(rafId);
			rafId = 0;
		}
		stopBufferedInputWatch?.();
		stopBufferedInputWatch = null;
		completeBuffered = null;
		if (activeBufferedTransition?.handle === handle) {
			activeBufferedTransition = null;
		}
	};
	/** 阶段 C：同帧原子切换（纯同步，中间不得 await / 让出任务）。 */
	const finishWith = (delta: number): void => {
		if (stopped) {
			return;
		}
		stopTransition();
		lock.unlock();
		clearAligning();
		hostEl.setCssProps({ top: '' });
		contEl.addClass('is-editing');
		// 同一同步任务内完成：先应用选中态与聚焦（两者可能触发浏览器 / CM 自身滚动），
		// 最后写最终滚动位置，保证对齐值不被覆盖；浏览器尚未绘制，用户只见对齐后的编辑态。
		view.applySelection(line);
		handle.focus();
		scrollEl.scrollTop = bufferedScrollTopBefore + delta;
	};
	const degradeToLegacy = (): void => {
		if (stopped) {
			return;
		}
		stopTransition();
		lock.unlock();
		clearAligning();
		hostEl.setCssProps({ top: '' });
		contEl.addClass('is-editing');
		view.applySelection(line);
		handle.focus();
		scrollEl.scrollTop = bufferedScrollTopBefore;
		alignCaretToClickPoint(handle, hostEl, bufferedPoint, scrollEl);
		scheduleCaretVisibilityGuard(
			view,
			handle,
			hostEl,
			bufferedPoint,
			scrollEl,
		);
	};

	// 隐藏层应用落点（不带 scrollIntoView，不改 scrollTop）
	if (!applyCaretPoint(handle, hostEl, bufferedPoint)) {
		degradeToLegacy();
		return;
	}
	// targetTop 启动时锁死（同 scheduleCaretBlockAlign 公式，滚动容器内容坐标为基准）
	let targetTop = Number.NaN;
	try {
		const scrollRect = scrollEl.getBoundingClientRect();
		const win0 = bufferedDoc.defaultView;
		const scrollPaddingTop = win0
			? Number.parseFloat(win0.getComputedStyle(scrollEl).paddingTop) || 0
			: 0;
		const scrollContentTop =
			scrollRect.top + scrollEl.clientTop + scrollPaddingTop;
		targetTop =
			caretAlignTargetTop(scrollContentTop, bufferedPoint.blockTop as number) -
			bufferedScrollTopBefore;
	} catch {
		targetTop = Number.NaN;
	}
	let initialHead: number | null = null;
	try {
		initialHead = handle.getEditorView()?.state.selection.main.head ?? null;
	} catch {
		initialHead = null;
	}
	if (
		!Number.isFinite(targetTop) ||
		typeof initialHead !== 'number' ||
		!Number.isFinite(initialHead) ||
		typeof window === 'undefined' ||
		!window.requestAnimationFrame
	) {
		degradeToLegacy();
		return;
	}

	/** 单步测量（不写外层 scrollTop）：ok / degrade / stale（已切换或选区变化）。 */
	const measureStep = (): 'ok' | 'degrade' | 'stale' => {
		try {
			lock.restoreReal();
			const cm = handle.getEditorView();
			if (!cm) {
				return 'degrade';
			}
			const head = cm.state.selection.main.head;
			if (head !== initialHead) {
				// 选区被外部改动：按当前最佳结果立即完成切换
				finishWith(bestDelta ?? 0);
				return 'stale';
			}
			const block = cm.lineBlockAt(head);
			if (!block) {
				return 'degrade';
			}
			const lineShifted = cm.documentTop + block.top;
			// 还原到未被纵向平移前的屏幕位置：lineShifted - shift
			const delta = computeBlockAlignDelta(lineShifted - shift, targetTop);
			if (delta === null) {
				return 'degrade';
			}
			bestDelta = delta;
			// 把点击行保持在目标屏幕 y 附近（shift = -delta），确保 CM 渲染并测量
			// 点击行周边的真实行高；下一帧 delta 随高度表刷新继续修正。
			setShift(-delta);
			const fingerprint = `${scrollEl.scrollHeight}|${hostEl.getBoundingClientRect().height}|${block.top}`;
			if (
				prevDelta !== null &&
				Math.abs(delta - prevDelta) <= 1 &&
				fingerprint === prevFingerprint
			) {
				stableFrames += 1;
			} else {
				stableFrames = 0;
			}
			prevDelta = delta;
			prevFingerprint = fingerprint;
			return 'ok';
		} catch {
			return 'degrade';
		}
	};

	activeBufferedTransition = {
		handle,
		cancel: () => {
			stopTransition();
			lock.unlock();
			clearAligning();
			hostEl.setCssProps({ top: '' });
		},
	};

	completeBuffered = (): void => {
		if (stopped) {
			return;
		}
		if (bestDelta === null) {
			const result = measureStep();
			if (result === 'degrade') {
				degradeToLegacy();
				return;
			}
			if (result === 'stale' || stopped) {
				return;
			}
		}
		if (bestDelta !== null) {
			finishWith(bestDelta);
		}
	};

	const firstResult = measureStep();
	if (firstResult === 'degrade') {
		degradeToLegacy();
		return;
	}
	if (firstResult === 'stale' || stopped) {
		return;
	}
	// 挂载 await 期间用户已操作：立即按当前最佳结果完成切换
	if (bufferedRushed) {
		completeBuffered();
		return;
	}

	const tick = (): void => {
		rafId = 0;
		if (stopped) {
			return;
		}
		if (view.continuationHandle !== handle) {
			// 外部已切换 / 退出编辑：只清理锁、类、监听与 rAF，不再写视图状态
			stopTransition();
			lock.unlock();
			clearAligning();
			hostEl.setCssProps({ top: '' });
			hostEl.remove();
			return;
		}
		frames += 1;
		const result = measureStep();
		if (result === 'degrade') {
			degradeToLegacy();
			return;
		}
		if (result === 'stale' || stopped) {
			return;
		}
		// CM 对长文档的测量是分多轮、延迟 ~50ms+ 触发的（实测隐藏期稳定若干帧后
		// 仍会再测一轮把高度表撑大；6 帧阈值实测会提前切换、误差 44~101px），
		// 故连续稳定帧数取 12（约 160ms）再切换。
		if (stableFrames >= 12 || frames >= 30) {
			finishWith(bestDelta ?? 0);
			return;
		}
		rafId = window.requestAnimationFrame(tick);
	};
	rafId = window.requestAnimationFrame(tick);
}

/**
 * 起一个**空草稿**续行编辑器（磁盘上尚无可编辑的续行块）。
 *
 * 与 `beginContinuationEdit` 同构，差别只在：空种子 / 磁盘上无块（不读块范围）/
 * 卡片底部无 `.card-continuation` 时临时建一个（`continuationDraftContainerEl`）。
 * **有内容才落盘**（空草稿在磁盘上不可表示，`isTaskContinuationLine('')` 恒 `false`）；
 * 提交统一走 `commitContinuationEdit` 的「任务行展开」分支。
 */
export async function beginNewContinuationEdit(
	view: TaskViewHost,
	line: number,
): Promise<void> {
	if (!view.supportsInlineEdit() || !view.file) {
		new Notice(t('notice.iotoTaskView.inlineEditUnavailable'));
		return;
	}
	if (view.continuationLine === line && view.continuationHandle) {
		return;
	}

	// 切换：先提交另一个编辑器（标题 / 另一条续行 / Section / 节标题），互斥
	await view.commitEdit();
	await view.commitContinuationEdit();
	await view.commitSectionEdit();
	await view.commitSectionTitleEdit();

	const file = view.file;
	if (!file) {
		return;
	}
	const cardEl = view.queryCard(line);
	if (!cardEl) {
		return;
	}
	if (continuationIndentForTaskLine(view.lineAt(line)) === null) {
		return; // 非任务行（DOM 与 data 不一致的兜底）
	}

	// 卡片底部：无续行容器则临时建一个（草稿专用）
	let contEl = cardEl.querySelector<HTMLElement>(
		'.ioto-task-view__card-continuation',
	);
	let createdContainer = false;
	if (!contEl) {
		contEl = cardEl.createDiv({
			cls: 'ioto-task-view__card-continuation',
			attr: { 'data-line': String(line) },
		});
		createdContainer = true;
	}
	// 折叠后新起一条续行同样要展开（正常路径是新建空容器 → 天然不折叠，此处为防御）。
	contEl.removeClass(CONTINUATION_COLLAPSED_CLASS);
	contEl.addClass('is-editing');
	// 防御：同一容器只允许一个编辑器宿主（历史空壳先清掉）
	contEl
		.querySelectorAll(':scope > .ioto-task-view__continuation-editor')
		.forEach((el) => el.remove());
	const hostEl = contEl.createDiv({
		cls: 'ioto-task-view__continuation-editor',
	});
	view.continuationHostEl = hostEl;
	view.continuationDraftContainerEl = createdContainer ? contEl : null;

	const handle = await mountEmbeddedEditor({
		app: view.app,
		hostEl,
		component: view,
		file,
		initialValue: '', // 空种子：有内容才落盘
		handlers: {
			onEnter: (cm) => view.onContinuationEnter(cm),
			onDeleteEmpty: () => view.onContinuationDeleteEmpty(),
			onIndent: () => false,
			onEscape: () => view.onContinuationEscape(),
			onKeyAction: (spec, cm) => view.pressContinuationEditorKey(spec, cm),
			shouldDeferBlur: () => view.externalWritebackActive,
			onBlurDeferred: () => {
				view.externalWritebackBlurred = true;
			},
			onBlur: () => {
				if (view.externalWritebackActive) {
					view.externalWritebackBlurred = true;
					return;
				}
				void view.commitContinuationEdit();
			},
			onChange: () => {
				if (view.externalWritebackActive) {
					view.externalWritebackDirty = true;
					return;
				}
				view.autosave.schedule();
			},
		},
	});
	if (!handle) {
		contEl.removeClass('is-editing');
		hostEl.remove();
		if (createdContainer) {
			contEl.remove();
		}
		view.continuationHostEl = null;
		view.continuationDraftContainerEl = null;
		new Notice(t('notice.iotoTaskView.inlineEditUnavailable'));
		return;
	}

	view.continuationLine = line;
	view.continuationStartLine = line + 1; // 草稿期占位，提交时不用
	view.continuationEndLine = line; // 空区间（start > end）
	view.continuationOriginalLines = [];
	view.continuationIsNew = true;
	view.continuationHandle = handle;
	view.applySelection(line);
	handle.focus();
}

/**
 * 续行编辑器 Enter：
 * - 普通列表行 → 放行核心（原生补 marker / 序号 / 空项退出）；
 * - 其余行 → 光标处裸换行（原语义，含 Shift+Enter）。
 */
// 键位清单：task-view-shortcut-spec.ts
export function onContinuationEnter(view: TaskViewHost, cm: EditorView): boolean {
	const { from, to } = cm.state.selection.main;
	const line = cm.state.doc.lineAt(from).text;
	if (shouldDelegateContinuationEnter(line)) {
		return false;
	}
	cm.dispatch({
		changes: { from, to, insert: '\n' },
		selection: { anchor: from + 1 },
		scrollIntoView: true,
	});
	return true;
}

/** 空内容 `Backspace`：删除整段续行并退出编辑。 */
export function onContinuationDeleteEmpty(view: TaskViewHost): boolean {
	window.setTimeout(() => void view.commitContinuationEdit(true), 0);
	return true;
}

/** `Esc`：先提交、再落回本卡选择态（与标题编辑器同构）。 */
export function onContinuationEscape(view: TaskViewHost): void {
	const line = view.continuationLine;
	if (line === null || view.continuationHandle === null) {
		return;
	}
	view.selectedLine = line;
	window.setTimeout(() => {
		void performContinuationEscape(view);
	}, 0);
}

/** `Esc` 的可等待核心：供动作占位符 `pressKey` 直接 await 完成。 */
export async function performContinuationEscape(
	view: TaskViewHost,
): Promise<void> {
	const line = view.continuationLine;
	if (line === null || view.continuationHandle === null) {
		return;
	}
	view.selectedLine = line;
	await view.commitContinuationEdit();
	const cardEl = view.queryCard(line);
	if (!cardEl) {
		view.renderNote(view.data);
		view.syncSelectionClass();
		return;
	}
	view.applySelection(line);
}

/**
 * 动作占位符 `{{key:...}}` 在续写区编辑器内的语义映射：
 * Enter / Shift+Enter 插入换行（委托语义不满足时返回 false）；
 * Escape 提交退出；Tab / Shift+Tab / Mod+Enter 不支持返回 false。
 */
export async function pressContinuationEditorKey(
	view: TaskViewHost,
	spec: EntryTemplateKeySpec,
	cm: EditorView,
): Promise<boolean> {
	switch (spec.key) {
		case 'Enter': {
			if (spec.mod) {
				return false;
			}
			return onContinuationEnter(view, cm);
		}
		case 'Escape': {
			if (spec.shift || spec.mod) {
				return false;
			}
			if (view.continuationLine === null || view.continuationHandle === null) {
				return false;
			}
			await performContinuationEscape(view);
			return true;
		}
		default:
			return false;
	}
}

/**
 * 提交 / 删段：读编辑器正文（去末尾空行）→ 按原公共前缀重新缩进写回。
 *
 * - **新建草稿**（`continuationIsNew`）：走「任务行展开」`commitTaskLineAction`，
 *   缩进从任务行推导；空草稿不落盘（磁盘上不可表示空续行）；
 * - **既有块**：`commitTaskContinuation` 整段替换（`''` → 删段，语义不变）；
 * - `forceEmpty`（空内容 `Backspace`）直接视为删段；
 * - 续行行数会变、后续卡 `data-line` 会漂 → 退出后**必须**整树重建；
 * - `conflict` 拉权威内容重绘；`ok` / `unchanged` 退出后**均**整树重建
 *   （`unchanged` 只表示磁盘无需再写，不代表 DOM 与 `data` 一致：
 *   编辑期节流自动落盘已同步 `view.data` 但不重绘）。[[Research-20261019-113227]] §4.1
 * - **编辑器 DOM 必须留到写盘 await 之后**再拆：`.is-editing` 一撤，只读区会立刻
 *   显示**进入编辑前的旧内容**；若这发生在 await 之前，浏览器会先画一帧「旧内容
 *   高度」，写完后 `renderNote` 再撑开 → 输入框「先缩小再扩大」
 *   （[[Report-20261019-115725]] §2）。
 */
export async function commitContinuationEdit(
	view: TaskViewHost,
	forceEmpty = false,
): Promise<void> {
	const handle = view.continuationHandle;
	if (!handle || view.continuationLine === null || !view.file) {
		return;
	}

	const rawText = handle.getValue();
	// 去掉末尾空行（编辑器习惯）；forceEmpty（空内容 Backspace）直接视为删段
	let nextText = rawText.replace(/\n+$/u, '');
	if (forceEmpty || rawText.trim().length === 0) {
		nextText = '';
	}

	const line = view.continuationLine;
	const startLine = view.continuationStartLine;
	const endLine = view.continuationEndLine;
	const originalLines = view.continuationOriginalLines;
	const isNew = view.continuationIsNew;
	const file = view.file;
	// 逻辑退出立刻生效（切断 blur / 自动落盘的重入），DOM 拆除延后到重绘前。
	view.autosave.cancel();
	view.continuationHandle = null;
	const releaseDom = (): void => {
		teardownContinuationEditorDom(
			view,
			handle,
			line,
			view.continuationDraftContainerEl,
		);
	};

	// ① 新草稿 + 空内容：磁盘上不可表示空续行 → 不落盘、不重绘
	if (isNew && nextText.length === 0) {
		view.continuationLine = null;
		view.continuationOriginalLines = [];
		releaseDom();
		return;
	}

	let outcome: CommitOutcome;
	if (isNew) {
		// ② 新建块：任务行展开成 `[任务行, ...新续行]`，缩进从任务行推导
		//（空块的 `commonIndentPrefix([])` 恒为 `''`，不能沿用）。
		const indent = continuationIndentForTaskLine(view.lineAt(line));
		if (indent === null) {
			view.continuationLine = null;
			view.continuationOriginalLines = [];
			releaseDom();
			return;
		}
		outcome = await commitTaskLineAction(view.app, file, {
			line,
			originalLine: view.lineAt(line),
			transform: (raw) => [
				raw,
				...indentContinuationLines(nextText, indent),
			],
			insertAfterContinuations: true, // 与既有续行（若竞态中出现）不抢位
		});
	} else {
		outcome = await commitTaskContinuation(view.app, file, {
			startLine,
			endLine,
			originalLines,
			nextText,
		});
	}
	view.continuationLine = null;
	view.continuationOriginalLines = [];
	view.applyOutcome(outcome);

	if (outcome.status === 'conflict') {
		await view.reloadFromVault();
		releaseDom();
		view.renderNote(view.data);
		return;
	}
	// 退出编辑的唯一收尾：除 conflict 外一律按最新 data 整树重建。
	// `unchanged` 只代表「磁盘无需再写」——编辑期的节流自动落盘可能已把新正文
	// 写盘并同步 `view.data`（autosaveContinuation 设计上不重绘），此刻只读 DOM
	// 仍停在进入编辑前的快照；续行行数若已变，后续卡片的 data-line 也一起漂。
	// 不能只 refreshCard(line)：行号漂移必须整树重算。[[Research-20261019-113227]] §4.1
	// releaseDom 与 renderNote 必须同在一个同步任务里：拆 DOM 会让卡片先退回**旧的**
	// 只读续行（高度塌缩），若两者之间隔着帧边界就是用户看到的「先缩小再扩大」。
	releaseDom();
	view.selectedLine = line;
	view.renderNote(view.data);
}

/** 续行编辑器 DOM 拆除（`destroyContinuationEditor` 与提交收尾共用）。 */
function teardownContinuationEditorDom(
	view: TaskViewHost,
	handle: EmbeddedEditorHandle | null,
	line: number | null,
	draftContainerEl: HTMLElement | null,
): void {
	if (handle) {
		// 隐藏期双缓冲过渡中被打断（切走 / 销毁 / 重绘）：先清锁、类、监听与 rAF，
		// 避免残留的访问器锁吞掉后续滚动写入（[[Plan-20261222-141423]] §3.6）。
		if (activeBufferedTransition?.handle === handle) {
			activeBufferedTransition.cancel();
		}
		try {
			handle.destroy();
		} catch {
			/* ignore */
		}
	}
	// destroy() 只 empty 了子节点，宿主 div 仍在 → 显式移除并置空
	view.continuationHostEl?.remove();
	view.continuationHostEl = null;
	if (line !== null) {
		const contEl = view
			.queryCard(line)
			?.querySelector<HTMLElement>('.ioto-task-view__card-continuation');
		contEl?.removeClass('is-editing');
		contEl?.removeClass('is-aligning');
	}
	// 新建草稿时临时建的空续行容器：一并回收，绝不留空壳
	if (draftContainerEl) {
		view.continuationDraftContainerEl = null;
		draftContainerEl.remove();
	}
	view.continuationIsNew = false;
}

/** 销毁续行编辑器：去 DOM 编辑态 + 卸载 handle + 置空（比对 `destroyActiveEditor`）。 */
export function destroyContinuationEditor(view: TaskViewHost): void {
	view.autosave.cancel();
	// 先置空，保证随后触发的 blur 走到 commitContinuationEdit 时直接短路。
	const handle = view.continuationHandle;
	view.continuationHandle = null;
	teardownContinuationEditorDom(
		view,
		handle,
		view.continuationLine,
		view.continuationDraftContainerEl,
	);
}

/**
 * 续行编辑态自动落盘：**只写盘，不退出编辑态**。
 *
 * 不 destroy、不 `renderNote`（避免编辑被打断）；成功后刷新续行块快照
 * （起止行号 + 原文），否则下一次落盘用旧序列判 `conflict`。
 */
export async function autosaveContinuation(view: TaskViewHost): Promise<void> {
	if (view.continuationIsNew) {
		return; // 草稿不自动落盘：首次写入统一由 blur / Esc 的 commitContinuationEdit 完成
	}
	const handle = view.continuationHandle;
	const line = view.continuationLine;
	const file = view.file;
	if (!handle || line === null || !file) {
		return;
	}
	if (view.autosaveRunning) {
		return;
	}

	const nextText = handle.getValue().replace(/\n+$/u, '');

	view.autosaveRunning = true;
	try {
		const outcome = await commitTaskContinuation(view.app, file, {
			startLine: view.continuationStartLine,
			endLine: view.continuationEndLine,
			originalLines: view.continuationOriginalLines,
			nextText,
		});

		// 落盘期间已退出编辑：以随后那次提交为准，不再改内存 / 快照
		if (view.continuationHandle !== handle || view.continuationLine !== line) {
			return;
		}
		view.syncCommittedContent(outcome);
		if (outcome.status === 'ok') {
			// 行数可能变化 → 按最新 data 重算块范围（父缩进 = 任务行缩进）
			const lines = view.data.split('\n');
			const parent = parentIndentLevelOfTaskLine(lines[line] ?? '');
			let end = line + 1;
			while (
				end < lines.length &&
				isTaskContinuationLine(lines[end] ?? '', parent)
			) {
				end += 1;
			}
			view.continuationStartLine = line + 1;
			view.continuationEndLine = end - 1;
			view.continuationOriginalLines = lines.slice(line + 1, end);
		}
	} finally {
		view.autosaveRunning = false;
	}
}
