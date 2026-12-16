/**
 * 条目模板编辑弹窗的 textarea 轻量补全浮层（[[Plan-20261215-142819]] 阶段 3）。
 *
 * 只负责 DOM、键盘仲裁、点触与定位；上下文解析、候选生成、替换计算与按键规则
 * 全部来自 `task-entry-template-completion.ts`。绑定顺序必须是「先补全层、后列表编辑」：
 * 浮层打开且按键被消费时 `preventDefault()` + `stopImmediatePropagation()` 阻断列表编辑；
 * 浮层关闭时不拦截任何按键，Enter / Tab 行为与改造前一致。
 */

import { t, type TranslationKey } from '../lang/helpter';
import {
	applyEntryTemplateCompletionEdit,
	getEntryTemplateCompletionItems,
	resolveEntryTemplateCompletionContext,
	resolveEntryTemplateCompletionKey,
	type EntryTemplateCompletionContext,
	type EntryTemplateCompletionItem,
	type EntryTemplateCompletionSources,
} from '../tasks-center/task-entry-template-completion';
import { applyTextareaEdit } from './list-edit-textarea';
import {
	CARET_POPOVER_MAX_WIDTH,
	CARET_POPOVER_MOBILE_BREAKPOINT,
	computeCaretPopoverPlacement,
	createCaretMirror,
	measureTextareaCaret,
	type CaretPopoverBounds,
} from './textarea-caret-position';

export interface EntryTemplateCompletionPopoverOptions {
	getSources: () => Promise<EntryTemplateCompletionSources>;
}

const INTERCEPTED_KEYUP = new Set([
	'ArrowDown',
	'ArrowUp',
	'Enter',
	'Tab',
	'Escape',
]);

function isImeComposing(event: KeyboardEvent): boolean {
	// 中文输入法上屏中：绝不触发也不拦截
	// eslint-disable-next-line @typescript-eslint/no-deprecated -- keyCode 229 是旧 IME 上屏的既有判据，无替代
	return event.isComposing || event.keyCode === 229;
}

export class EntryTemplateCompletionPopover {
	private readonly doc: Document;
	private readonly win: Window;
	private readonly textArea: HTMLTextAreaElement;
	private readonly options: EntryTemplateCompletionPopoverOptions;
	private readonly wrapperEl: HTMLDivElement;
	private readonly popoverEl: HTMLDivElement;
	private readonly cleanups: Array<() => void> = [];
	private isOpen = false;
	private destroyed = false;
	private suppress = false;
	private context: EntryTemplateCompletionContext | null = null;
	private items: EntryTemplateCompletionItem[] = [];
	private selectedIndex = 0;
	private itemEls: HTMLButtonElement[] = [];
	private sources: EntryTemplateCompletionSources | null = null;
	private sourcesPromise: Promise<EntryTemplateCompletionSources> | null = null;
	private refreshToken = 0;
	private blurTimer: number | null = null;
	private mirrorEl: HTMLDivElement | null = null;
	private positionFrame: number | null = null;
	private readonly mobileQuery: MediaQueryList | null;

	constructor(
		textArea: HTMLTextAreaElement,
		options: EntryTemplateCompletionPopoverOptions,
	) {
		this.textArea = textArea;
		this.options = options;
		this.doc = textArea.ownerDocument;
		this.win = this.doc.defaultView ?? window;
		this.mobileQuery =
			typeof this.win.matchMedia === 'function'
				? this.win.matchMedia(
						`(max-width: ${CARET_POPOVER_MOBILE_BREAKPOINT}px)`,
					)
				: null;

		this.wrapperEl = this.doc.createElement('div');
		this.wrapperEl.className =
			'ioto-tasks-center__entry-template-editor';
		const parentEl = textArea.parentElement;
		if (parentEl) {
			parentEl.insertBefore(this.wrapperEl, textArea);
			this.wrapperEl.appendChild(textArea);
		}

		this.popoverEl = this.doc.createElement('div');
		this.popoverEl.className =
			'ioto-tasks-center__entry-template-completion is-hidden';
		this.popoverEl.setAttribute('role', 'listbox');
		this.wrapperEl.appendChild(this.popoverEl);

		this.bindEvents();
	}

	destroy(): void {
		this.destroyed = true;
		this.close();
		for (const cleanup of this.cleanups) {
			cleanup();
		}
		this.cleanups.length = 0;
		if (this.mirrorEl) {
			this.mirrorEl.remove();
			this.mirrorEl = null;
		}
		if (this.wrapperEl.parentElement) {
			if (this.textArea.parentElement === this.wrapperEl) {
				this.wrapperEl.parentElement.insertBefore(
					this.textArea,
					this.wrapperEl,
				);
			}
			this.wrapperEl.remove();
		}
	}

	private bindEvents(): void {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (isImeComposing(event)) {
				return;
			}
			const action = resolveEntryTemplateCompletionKey(event.key, {
				open: this.isOpen,
				hasItems: this.items.length > 0,
			});
			if (!action) {
				return;
			}
			if (
				action === 'accept' &&
				(event.ctrlKey || event.metaKey || event.altKey)
			) {
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();
			switch (action) {
				case 'next':
					this.moveSelection(1);
					break;
				case 'prev':
					this.moveSelection(-1);
					break;
				case 'accept':
					this.acceptSelected();
					break;
				case 'close':
					this.close();
					break;
			}
		};
		this.textArea.addEventListener('keydown', onKeyDown);
		this.cleanups.push(() => {
			this.textArea.removeEventListener('keydown', onKeyDown);
		});

		const onInput = (event: Event): void => {
			if (this.suppress) {
				return;
			}
			if (event instanceof InputEvent && event.isComposing) {
				return;
			}
			void this.refresh();
		};
		this.textArea.addEventListener('input', onInput);
		this.cleanups.push(() => {
			this.textArea.removeEventListener('input', onInput);
		});

		const onKeyUp = (event: KeyboardEvent): void => {
			if (this.suppress || isImeComposing(event)) {
				return;
			}
			if (INTERCEPTED_KEYUP.has(event.key)) {
				return;
			}
			void this.refresh();
		};
		this.textArea.addEventListener('keyup', onKeyUp);
		this.cleanups.push(() => {
			this.textArea.removeEventListener('keyup', onKeyUp);
		});

		const onBlur = (): void => {
			if (!this.isOpen) {
				return;
			}
			if (this.blurTimer !== null) {
				this.win.clearTimeout(this.blurTimer);
			}
			this.blurTimer = this.win.setTimeout(() => {
				this.blurTimer = null;
				if (this.doc.activeElement !== this.textArea) {
					this.close();
				}
			}, 150);
		};
		this.textArea.addEventListener('blur', onBlur);
		this.cleanups.push(() => {
			this.textArea.removeEventListener('blur', onBlur);
		});

		const onSelectionChange = (): void => {
			if (!this.isOpen || this.suppress) {
				return;
			}
			if (this.doc.activeElement !== this.textArea) {
				this.close();
			}
		};
		this.doc.addEventListener('selectionchange', onSelectionChange);
		this.cleanups.push(() => {
			this.doc.removeEventListener('selectionchange', onSelectionChange);
		});

		const onDocMouseDown = (event: MouseEvent): void => {
			if (!this.isOpen) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (this.wrapperEl.contains(target)) {
				return;
			}
			this.close();
		};
		this.doc.addEventListener('mousedown', onDocMouseDown, true);
		this.cleanups.push(() => {
			this.doc.removeEventListener('mousedown', onDocMouseDown, true);
		});

		const onWindowScroll = (event: Event): void => {
			if (!this.isOpen) {
				return;
			}
			const target = event.target;
			if (target === this.textArea) {
				this.schedulePositionUpdate();
				return;
			}
			if (target instanceof Node && this.popoverEl.contains(target)) {
				return;
			}
			this.close();
		};
		this.win.addEventListener('scroll', onWindowScroll, true);
		this.cleanups.push(() => {
			this.win.removeEventListener('scroll', onWindowScroll, true);
		});

		const onTextAreaScroll = (): void => {
			if (!this.isOpen) {
				return;
			}
			this.schedulePositionUpdate();
		};
		this.textArea.addEventListener('scroll', onTextAreaScroll);
		this.cleanups.push(() => {
			this.textArea.removeEventListener('scroll', onTextAreaScroll);
		});

		const onWindowResize = (): void => {
			if (!this.isOpen) {
				return;
			}
			this.schedulePositionUpdate();
		};
		this.win.addEventListener('resize', onWindowResize);
		this.cleanups.push(() => {
			this.win.removeEventListener('resize', onWindowResize);
		});
	}

	private async refresh(): Promise<void> {
		if (this.destroyed || this.suppress) {
			return;
		}
		const text = this.textArea.value;
		const cursor = this.textArea.selectionStart;
		if (this.textArea.selectionStart !== this.textArea.selectionEnd) {
			this.close();
			return;
		}
		const context = resolveEntryTemplateCompletionContext(text, cursor);
		if (!context) {
			this.close();
			return;
		}
		const token = this.refreshToken + 1;
		this.refreshToken = token;
		if (!this.isOpen) {
			this.isOpen = true;
			this.sources = null;
			this.sourcesPromise = null;
			this.selectedIndex = 0;
		}
		this.context = context;

		let sources = this.sources;
		if (!sources) {
			if (!this.sourcesPromise) {
				this.sourcesPromise = this.loadSources();
			}
			sources = await this.sourcesPromise;
			if (this.destroyed || token !== this.refreshToken) {
				return;
			}
			this.sources = sources;
		}

		const items = getEntryTemplateCompletionItems(context, sources);
		if (token !== this.refreshToken) {
			return;
		}
		this.items = items;
		if (this.selectedIndex >= items.length) {
			this.selectedIndex = 0;
		}
		if (
			items.length === 0 &&
			context.kind !== 'hotkey' &&
			context.kind !== 'command'
		) {
			this.close();
			return;
		}
		this.render();
	}

	private async loadSources(): Promise<EntryTemplateCompletionSources> {
		try {
			return await this.options.getSources();
		} catch (error) {
			console.error(
				'[ioto-tasks-center] failed to collect entry template completion sources',
				error,
			);
			return { commands: [], hotkeys: [] };
		}
	}

	private close(): void {
		this.refreshToken += 1;
		if (this.blurTimer !== null) {
			this.win.clearTimeout(this.blurTimer);
			this.blurTimer = null;
		}
		if (this.positionFrame !== null) {
			if (typeof this.win.cancelAnimationFrame === 'function') {
				this.win.cancelAnimationFrame(this.positionFrame);
			}
			this.positionFrame = null;
		}
		this.isOpen = false;
		this.context = null;
		this.items = [];
		this.selectedIndex = 0;
		this.itemEls = [];
		this.sources = null;
		this.sourcesPromise = null;
		this.popoverEl.empty();
		this.popoverEl.classList.remove('is-caret-positioned');
		this.popoverEl.setCssStyles({
			top: '',
			left: '',
			maxWidth: '',
			maxHeight: '',
			overflowY: '',
		});
		this.popoverEl.classList.add('is-hidden');
	}

	private render(): void {
		this.popoverEl.empty();
		this.itemEls = [];
		this.popoverEl.classList.remove('is-hidden');
		this.popoverEl.setAttribute(
			'aria-label',
			t('settings.entryTemplates.syntax.completion.listAria'),
		);
		if (this.items.length === 0) {
			const emptyKey: TranslationKey =
				this.context?.kind === 'hotkey'
					? 'settings.entryTemplates.syntax.completion.emptyHotkey'
					: 'settings.entryTemplates.syntax.completion.emptyCommand';
			this.popoverEl.createDiv({
				cls: 'ioto-tasks-center__entry-template-completion-empty',
				text: t(emptyKey),
			});
			this.updatePosition();
			return;
		}
		const listEl = this.popoverEl.createDiv({
			cls: 'ioto-tasks-center__entry-template-completion-list',
		});
		this.items.forEach((item, index) => {
			const buttonEl = listEl.createEl('button', {
				cls: 'ioto-tasks-center__entry-template-completion-item',
			});
			buttonEl.type = 'button';
			buttonEl.setAttribute('role', 'option');
			buttonEl.setAttribute(
				'aria-selected',
				index === this.selectedIndex ? 'true' : 'false',
			);
			if (index === this.selectedIndex) {
				buttonEl.classList.add('is-selected');
			}
			buttonEl.createSpan({
				cls: 'ioto-tasks-center__entry-template-completion-label',
				text: item.label,
			});
			const detailText =
				item.detail ??
				(item.detailKey
					? t(item.detailKey as TranslationKey)
					: '');
			if (detailText.length > 0) {
				buttonEl.createSpan({
					cls: 'ioto-tasks-center__entry-template-completion-detail',
					text: detailText,
				});
			}
			buttonEl.addEventListener('mousedown', (event) => {
				event.preventDefault();
			});
			buttonEl.addEventListener('click', (event) => {
				event.preventDefault();
				this.accept(item);
			});
			this.itemEls.push(buttonEl);
		});
		this.updatePosition();
	}

	private isCaretModeAvailable(): boolean {
		if (!this.mobileQuery || this.mobileQuery.matches) {
			return false;
		}
		return !this.doc.body?.classList.contains('is-phone');
	}

	private schedulePositionUpdate(): void {
		if (this.destroyed) {
			return;
		}
		if (typeof this.win.requestAnimationFrame !== 'function') {
			this.updatePosition();
			return;
		}
		if (this.positionFrame !== null) {
			return;
		}
		this.positionFrame = this.win.requestAnimationFrame(() => {
			this.positionFrame = null;
			this.updatePosition();
		});
	}

	private getCaretBounds(): CaretPopoverBounds {
		const container = this.textArea.closest<HTMLElement>('.modal-content');
		const containerRect = container
			? container.getBoundingClientRect()
			: {
					top: 0,
					left: 0,
					bottom: this.win.innerHeight,
					right: this.win.innerWidth,
				};
		const wrapperRect = this.wrapperEl.getBoundingClientRect();
		return {
			top: Math.max(containerRect.top, 0) - wrapperRect.top,
			bottom:
				Math.min(containerRect.bottom, this.win.innerHeight) -
				wrapperRect.top,
			left: Math.max(containerRect.left, 0) - wrapperRect.left,
			right:
				Math.min(containerRect.right, this.win.innerWidth) -
				wrapperRect.left,
		};
	}

	private applyFallbackPosition(): void {
		this.popoverEl.classList.remove('is-caret-positioned');
		this.popoverEl.setCssStyles({
			top: '',
			left: '',
			maxWidth: '',
			maxHeight: '',
			overflowY: '',
		});
	}

	private updatePosition(): void {
		if (!this.isOpen || this.popoverEl.classList.contains('is-hidden')) {
			return;
		}
		if (!this.isCaretModeAvailable()) {
			this.applyFallbackPosition();
			return;
		}
		if (!this.mirrorEl) {
			this.mirrorEl = createCaretMirror(this.doc);
			this.wrapperEl.appendChild(this.mirrorEl);
		}
		this.popoverEl.setCssStyles({ maxHeight: '', overflowY: '' });
		const anchor = measureTextareaCaret(
			this.wrapperEl,
			this.textArea,
			this.mirrorEl,
		);
		if (!anchor) {
			this.applyFallbackPosition();
			return;
		}
		const bounds = this.getCaretBounds();
		const boundsWidth = bounds.right - bounds.left;
		const boundsHeight = bounds.bottom - bounds.top;
		if (boundsWidth <= 0 || boundsHeight <= 0) {
			this.applyFallbackPosition();
			return;
		}
		// 定位类必须在测宽前就位，否则首帧量到未定位宽度，后续刷新会水平跳动
		this.popoverEl.classList.add('is-caret-positioned');
		const maxWidth = Math.max(
			0,
			Math.min(CARET_POPOVER_MAX_WIDTH, boundsWidth),
		);
		this.popoverEl.setCssStyles({ maxWidth: `${maxWidth}px` });
		const popupWidth = this.popoverEl.offsetWidth;
		const popupHeight = this.popoverEl.offsetHeight;
		if (popupWidth <= 0 || popupHeight <= 0) {
			this.applyFallbackPosition();
			return;
		}
		const placement = computeCaretPopoverPlacement({
			anchor,
			popupWidth,
			popupHeight,
			bounds,
		});
		if (!placement) {
			this.applyFallbackPosition();
			return;
		}
		this.popoverEl.setCssStyles({
			top: `${placement.top}px`,
			left: `${placement.left}px`,
			maxWidth: `${placement.maxWidth}px`,
			maxHeight:
				placement.maxHeight !== null ? `${placement.maxHeight}px` : '',
			overflowY: placement.maxHeight !== null ? 'auto' : '',
		});
	}

	private moveSelection(delta: number): void {
		if (this.items.length === 0) {
			return;
		}
		const nextIndex =
			(this.selectedIndex + delta + this.items.length) %
			this.items.length;
		this.selectedIndex = nextIndex;
		this.itemEls.forEach((el, index) => {
			const selected = index === this.selectedIndex;
			el.classList.toggle('is-selected', selected);
			el.setAttribute('aria-selected', selected ? 'true' : 'false');
			if (selected) {
				el.scrollIntoView({ block: 'nearest' });
			}
		});
	}

	private acceptSelected(): void {
		const item = this.items[this.selectedIndex];
		if (!item) {
			return;
		}
		this.accept(item);
	}

	private accept(item: EntryTemplateCompletionItem): void {
		const context = this.context;
		if (!context) {
			return;
		}
		const edit = applyEntryTemplateCompletionEdit(
			this.textArea.value,
			context,
			item,
		);
		this.suppress = true;
		try {
			applyTextareaEdit(this.textArea, {
				text: edit.text,
				start: edit.cursor,
				end: edit.cursor,
			});
		} finally {
			this.suppress = false;
		}
		this.close();
	}
}
