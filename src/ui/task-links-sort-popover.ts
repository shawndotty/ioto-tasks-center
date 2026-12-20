/**
 * 笔记浏览窗口的「排序」浮层（[[Plan-20261220-112436]] §三 M3）。
 *
 * 结构、定位、外点关闭、手机底部弹层与 `TaskLinksFilterPopover` 同源，差异只在
 * **单选且点击即关闭**、无分隔线、无重置行（确认口径：只要 6 项、不要恢复默认）。
 *
 * 🔴 刻意复用 `ioto-tasks-center__task-links-filter-*` 样式类：样式源仍在
 *    `styles.css` 这套浮层规则里，避免复制一套 CSS 造成两套视觉漂移；
 *    本文件只额外加一个排序标记类 `ioto-tasks-center__task-links-sort-popover`。
 */

import { Platform, setIcon } from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import {
	LINK_BROWSER_SORT_MODE_ORDER,
	type LinkBrowserSortMode,
} from '../tasks-center/link-browser-sort';

/** 排序模式 → 文案 key；浮层行与弹窗按钮 `aria-label` 共用，避免两处映射漂移。 */
export const LINK_BROWSER_SORT_LABEL_KEY: Record<
	LinkBrowserSortMode,
	TranslationKey
> = {
	'updated-desc': 'taskLinks.sort.updatedDesc',
	'updated-asc': 'taskLinks.sort.updatedAsc',
	'created-desc': 'taskLinks.sort.createdDesc',
	'created-asc': 'taskLinks.sort.createdAsc',
	'name-asc': 'taskLinks.sort.nameAsc',
	'name-desc': 'taskLinks.sort.nameDesc',
};

export function sortModeLabelKey(mode: LinkBrowserSortMode): TranslationKey {
	return LINK_BROWSER_SORT_LABEL_KEY[mode];
}

export interface TaskLinksSortPopoverOptions {
	/** 定位锚点 = 搜索行右端的「排序」按钮。 */
	anchorEl: HTMLElement;
	/** 定位基准 = 左栏（DOM 宿主；定位本身用 fixed + 视口坐标）。 */
	containerEl: HTMLElement;
	/** 插在它之前（= 列表），Tab 顺序才成为「搜索框 → 筛选 → 排序 → 选项 → 列表」。 */
	beforeEl?: HTMLElement | null;
	/** 打开瞬间的当前排序。 */
	mode: LinkBrowserSortMode;
	/** 选中某行 → 弹窗的唯一漏斗（先应用排序，再由本浮层关闭回焦）。 */
	onSelect: (mode: LinkBrowserSortMode) => void;
	/** 关闭后的通知（外部要刷入口按钮的 `aria-expanded`）。 */
	onClose?: () => void;
}

const POPOVER_CLASS =
	'ioto-tasks-center__task-links-filter-popover ioto-tasks-center__task-links-sort-popover';
const ROW_CLASS = 'ioto-tasks-center__task-links-filter-row';
const CHECK_CLASS = 'ioto-tasks-center__task-links-filter-check';
const LABEL_CLASS = 'ioto-tasks-center__task-links-filter-label';

export class TaskLinksSortPopover {
	private readonly doc: Document;
	private containerEl: HTMLDivElement | null = null;
	private readonly rows = new Map<LinkBrowserSortMode, HTMLButtonElement>();
	private outsideMouseDownHandler: ((event: MouseEvent) => void) | null = null;
	private closeHandler: (() => void) | null = null;
	private anchorEl: HTMLElement | null = null;

	constructor(doc: Document) {
		this.doc = doc;
	}

	open(options: TaskLinksSortPopoverOptions): void {
		// 重开 = 重建：行态与当前值一一对应，DOM 很小，成本可忽略。
		this.close();

		const containerEl = this.doc.createElement('div');
		containerEl.className = POPOVER_CLASS;
		containerEl.setAttr('role', 'group');
		containerEl.setAttr('aria-label', t('taskLinks.sort.label'));

		this.rows.clear();
		for (const mode of LINK_BROWSER_SORT_MODE_ORDER) {
			const rowEl = containerEl.createEl('button', {
				cls: ROW_CLASS,
				attr: { type: 'button', 'data-sort-mode': mode },
			});
			const checkEl = rowEl.createSpan({ cls: CHECK_CLASS });
			setIcon(checkEl, 'check');
			rowEl.createSpan({
				cls: LABEL_CLASS,
				text: t(sortModeLabelKey(mode)),
			});
			rowEl.addEventListener('mousedown', (event) => {
				event.preventDefault(); // 不抢焦点、避免聚焦跳变
			});
			rowEl.addEventListener('click', (event) => {
				event.preventDefault();
				// 先应用排序，再把焦点还给排序按钮。
				options.onSelect(mode);
				this.close({ restoreFocus: true });
			});
			this.rows.set(mode, rowEl);
		}

		this.containerEl = containerEl;
		this.anchorEl = options.anchorEl;
		this.closeHandler = options.onClose ?? null;
		// 插在列表之前：Tab 顺序 = 视觉顺序（搜索框 → 筛选 → 排序 → 选项 → 列表）。
		const beforeEl = options.beforeEl;
		if (beforeEl && beforeEl.parentElement === options.containerEl) {
			options.containerEl.insertBefore(containerEl, beforeEl);
		} else {
			options.containerEl.appendChild(containerEl);
		}
		if (!this.placeAsSheet()) {
			this.positionAtAnchor(options.anchorEl);
		}
		this.sync(options.mode);

		this.outsideMouseDownHandler = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			// 点锚点按钮交给它自己的 click 分支（那里会 toggle），这里放手。
			if (
				this.containerEl?.contains(target) ||
				this.anchorEl?.contains(target)
			) {
				return;
			}
			this.close();
		};
		this.doc.addEventListener(
			'mousedown',
			this.outsideMouseDownHandler,
			true,
		);
	}

	isOpen(): boolean {
		return this.containerEl !== null;
	}

	/** 外部改排序时同步选中行（`aria-pressed` 承载选中态）。 */
	sync(mode: LinkBrowserSortMode): void {
		for (const [rowMode, rowEl] of this.rows) {
			rowEl.setAttribute('aria-pressed', String(rowMode === mode));
		}
	}

	close(options: { restoreFocus?: boolean } = {}): void {
		if (this.outsideMouseDownHandler) {
			this.doc.removeEventListener(
				'mousedown',
				this.outsideMouseDownHandler,
				true,
			);
			this.outsideMouseDownHandler = null;
		}

		const hadContainer = this.containerEl !== null;
		this.containerEl?.remove();
		this.containerEl = null;
		this.rows.clear();

		const anchorEl = this.anchorEl;
		this.anchorEl = null;
		if (options.restoreFocus) {
			anchorEl?.focus();
		}

		const onClose = this.closeHandler;
		this.closeHandler = null;
		if (hadContainer) {
			onClose?.();
		}
	}

	destroy(): void {
		this.close();
	}

	/** 手机：底部弹层，JS 不写 left/top，定宽与定位全交给 CSS。 */
	private placeAsSheet(): boolean {
		if (!Platform.isPhone) {
			return false;
		}
		this.containerEl?.addClass('is-sheet');
		return true;
	}

	/**
	 * 与 `TaskLinksFilterPopover.positionAtAnchor` 同源：右对齐锚点、下方优先；
	 * 越界翻到上方，四周各夹 8px；`fixed` + 视口坐标，不被 `.modal-content` 裁切。
	 */
	private positionAtAnchor(anchorEl: HTMLElement): void {
		const popoverEl = this.containerEl;
		if (!popoverEl) {
			return;
		}

		const anchorRect = anchorEl.getBoundingClientRect();
		const popoverRect = popoverEl.getBoundingClientRect();
		const view = this.doc.defaultView;
		const viewportWidth = view?.innerWidth ?? 0;
		const viewportHeight = view?.innerHeight ?? 0;

		const padding = 8;
		const gap = 6;
		let left = anchorRect.right - popoverRect.width;
		left = Math.max(
			padding,
			Math.min(left, viewportWidth - popoverRect.width - padding),
		);

		let top = anchorRect.bottom + gap;
		if (top + popoverRect.height > viewportHeight - padding) {
			top = anchorRect.top - popoverRect.height - gap;
		}
		top = Math.max(
			padding,
			Math.min(top, viewportHeight - popoverRect.height - padding),
		);

		popoverEl.style.left = `${left}px`;
		popoverEl.style.top = `${top}px`;
	}
}
