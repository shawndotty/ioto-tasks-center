/**
 * 创建任务弹窗「任务名称」历史名称补全浮层（[[Plan-20261228-114017]] 阶段 2）。
 *
 * 对齐 `ProjectScopeCompletionPopover`，但只服务单行 `<input>`，去掉光标镜像与 caret 定位。
 * 按键仲裁的唯一入口是 `handleKeyDown(event)`，由 `TaskCreationModal` 的单一 keydown
 * 处理器最先调用，避免监听器顺序把「选候选」变成「提交弹窗」。
 */

import { Scope, type Keymap } from 'obsidian';
import { t } from '../lang/helpter';
import {
	getTaskNameCompletionItems,
	resolveTaskNameCompletionKey,
	type TaskNameCompletionItem,
} from '../tasks-center/task-name-completion';

export interface TaskNameCompletionPopoverOptions {
	items: readonly TaskNameCompletionItem[];
	/** 弹窗自己的 scope：作为补全 scope 的父级，放行其他按键。 */
	parentScope: Scope;
	/** 浮层打开期间临时压入补全 scope（Esc 先于 Modal 的关闭键处理）。 */
	keymap: Keymap;
	onAccept?: (name: string) => void;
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

export class TaskNameCompletionPopover {
	private readonly doc: Document;
	private readonly win: Window;
	private readonly inputEl: HTMLInputElement;
	private readonly options: TaskNameCompletionPopoverOptions;
	private readonly wrapperEl: HTMLDivElement;
	private readonly popoverEl: HTMLDivElement;
	private readonly cleanups: Array<() => void> = [];
	private readonly popoverScope: Scope;
	private scopePushed = false;
	private isOpen = false;
	private destroyed = false;
	private suppress = false;
	private items: TaskNameCompletionItem[] = [];
	private selectedIndex = 0;
	private itemEls: HTMLButtonElement[] = [];
	private blurTimer: number | null = null;

	constructor(
		inputEl: HTMLInputElement,
		options: TaskNameCompletionPopoverOptions,
	) {
		this.inputEl = inputEl;
		this.options = options;
		this.doc = inputEl.ownerDocument;
		this.win = this.doc.defaultView ?? window;

		this.wrapperEl = this.doc.createElement('div');
		this.wrapperEl.className = 'ioto-tasks-center__task-name-completion-editor';
		const parentEl = inputEl.parentElement;
		if (parentEl) {
			parentEl.insertBefore(this.wrapperEl, inputEl);
			this.wrapperEl.appendChild(inputEl);
		}

		this.popoverEl = this.doc.createElement('div');
		this.popoverEl.className = 'ioto-tasks-center__task-name-completion is-hidden';
		this.popoverEl.setAttribute('role', 'listbox');
		this.wrapperEl.appendChild(this.popoverEl);

		this.popoverScope = new Scope(options.parentScope);
		this.popoverScope.register([], 'Escape', () => {
			if (!this.isOpen) {
				return undefined;
			}
			this.close();
			return false;
		});

		this.bindEvents();
	}

	/**
	 * 由 `TaskCreationModal` 单一 keydown 处理器最先调用。
	 * @returns true 表示浮层已消费按键（调用方须立即 return，不得再走 Enter 提交）。
	 */
	handleKeyDown(event: KeyboardEvent): boolean {
		if (this.destroyed || isImeComposing(event)) {
			return false;
		}
		const action = resolveTaskNameCompletionKey(event.key, {
			open: this.isOpen,
			hasItems: this.items.length > 0,
		});
		if (!action) {
			return false;
		}
		if (
			action === 'accept' &&
			(event.ctrlKey || event.metaKey || event.altKey)
		) {
			return false;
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
		return true;
	}

	destroy(): void {
		this.destroyed = true;
		this.close();
		for (const cleanup of this.cleanups) {
			cleanup();
		}
		this.cleanups.length = 0;
		if (this.wrapperEl.parentElement) {
			if (this.inputEl.parentElement === this.wrapperEl) {
				this.wrapperEl.parentElement.insertBefore(
					this.inputEl,
					this.wrapperEl,
				);
			}
			this.wrapperEl.remove();
		}
	}

	private bindEvents(): void {
		const onInput = (event: Event): void => {
			if (this.suppress) {
				return;
			}
			if (event instanceof InputEvent && event.isComposing) {
				this.close();
				return;
			}
			this.refresh();
		};
		this.inputEl.addEventListener('input', onInput);
		this.cleanups.push(() => {
			this.inputEl.removeEventListener('input', onInput);
		});

		const onKeyUp = (event: KeyboardEvent): void => {
			if (this.suppress || isImeComposing(event)) {
				return;
			}
			if (INTERCEPTED_KEYUP.has(event.key)) {
				return;
			}
			this.refresh();
		};
		this.inputEl.addEventListener('keyup', onKeyUp);
		this.cleanups.push(() => {
			this.inputEl.removeEventListener('keyup', onKeyUp);
		});

		const onFocus = (): void => {
			if (this.suppress) {
				return;
			}
			this.refresh();
		};
		this.inputEl.addEventListener('focus', onFocus);
		this.cleanups.push(() => {
			this.inputEl.removeEventListener('focus', onFocus);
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
				if (this.doc.activeElement !== this.inputEl) {
					this.close();
				}
			}, 150);
		};
		this.inputEl.addEventListener('blur', onBlur);
		this.cleanups.push(() => {
			this.inputEl.removeEventListener('blur', onBlur);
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
			if (target instanceof Node && this.popoverEl.contains(target)) {
				return;
			}
			this.close();
		};
		this.win.addEventListener('scroll', onWindowScroll, true);
		this.cleanups.push(() => {
			this.win.removeEventListener('scroll', onWindowScroll, true);
		});

		const onWindowResize = (): void => {
			if (!this.isOpen) {
				return;
			}
			this.close();
		};
		this.win.addEventListener('resize', onWindowResize);
		this.cleanups.push(() => {
			this.win.removeEventListener('resize', onWindowResize);
		});
	}

	private refresh(): void {
		if (this.destroyed || this.suppress) {
			return;
		}
		if (this.inputEl.value.trim().length === 0) {
			this.close();
			return;
		}
		const items = getTaskNameCompletionItems(
			this.inputEl.value,
			this.options.items,
		);
		if (items.length === 0) {
			this.close();
			return;
		}
		if (!this.isOpen) {
			this.selectedIndex = 0;
			this.isOpen = true;
			this.pushScope();
		}
		this.items = items;
		if (this.selectedIndex >= items.length) {
			this.selectedIndex = 0;
		}
		this.render();
	}

	private pushScope(): void {
		if (this.scopePushed) {
			return;
		}
		this.options.keymap.pushScope(this.popoverScope);
		this.scopePushed = true;
	}

	private popScope(): void {
		if (!this.scopePushed) {
			return;
		}
		this.options.keymap.popScope(this.popoverScope);
		this.scopePushed = false;
	}

	private close(): void {
		this.popScope();
		if (this.blurTimer !== null) {
			this.win.clearTimeout(this.blurTimer);
			this.blurTimer = null;
		}
		this.isOpen = false;
		this.items = [];
		this.selectedIndex = 0;
		this.itemEls = [];
		this.popoverEl.empty();
		this.popoverEl.classList.add('is-hidden');
	}

	private render(): void {
		this.popoverEl.empty();
		this.itemEls = [];
		this.popoverEl.classList.remove('is-hidden');
		this.popoverEl.setAttribute(
			'aria-label',
			t('modal.taskNameCompletion.ariaLabel'),
		);
		const listEl = this.popoverEl.createDiv({
			cls: 'ioto-tasks-center__task-name-completion-list',
		});
		this.items.forEach((item, index) => {
			const buttonEl = listEl.createEl('button', {
				cls: 'ioto-tasks-center__task-name-completion-item',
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
				cls: 'ioto-tasks-center__task-name-completion-label',
				text: item.label,
			});
			buttonEl.addEventListener('mousedown', (event) => {
				event.preventDefault();
			});
			buttonEl.addEventListener('click', (event) => {
				event.preventDefault();
				this.accept(item);
			});
			this.itemEls.push(buttonEl);
		});
	}

	private moveSelection(delta: number): void {
		if (this.items.length === 0) {
			return;
		}
		this.selectedIndex =
			(this.selectedIndex + delta + this.items.length) % this.items.length;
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

	private accept(item: TaskNameCompletionItem): void {
		// 只抑制回填本身可能派发的 input/focus 事件；回填结束后立即解除，
		// 让用户紧接着打的第一个字符就能重新过滤候选。
		this.suppress = true;
		try {
			this.options.onAccept?.(item.label);
		} finally {
			this.suppress = false;
		}
		this.close();
		this.inputEl.focus();
	}
}
