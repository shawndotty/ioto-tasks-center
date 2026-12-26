/**
 * 项目轨迹 L2 / L3 常驻内联搜索栏（[[Plan-20261226-224801]] §2.3）。
 *
 * 只在 `buildShell()` 创建一次 DOM，之后只更新属性 / 显隐，不随列表重绘重建：
 * 输入框不失焦、IME 组字不被中断。只负责输入与展示，过滤与索引导航由视图负责。
 */

import { setIcon } from 'obsidian';

import { t } from '../../lang/helpter';
import type { PeriodTraceViewContext } from './context';

export const PERIOD_TRACE_SEARCH_DEBOUNCE_MS = 150;

export class PeriodTraceSearchBar {
	readonly el: HTMLElement;
	private readonly inputEl: HTMLInputElement;
	private readonly clearEl: HTMLButtonElement;
	private readonly metaEl: HTMLElement;
	private debounceTimer: number | null = null;
	private composing = false;

	constructor(
		parent: HTMLElement,
		private readonly ctx: PeriodTraceViewContext,
	) {
		this.el = parent.createDiv({ cls: 'ioto-pt-search' });
		this.el.hidden = true;
		this.inputEl = this.el.createEl('input', {
			cls: 'ioto-pt-search__input',
			attr: {
				type: 'search',
				placeholder: t('periodTrace.search.placeholder'),
				'aria-label': t('periodTrace.search.label'),
				enterkeyhint: 'search',
				autocomplete: 'off',
				spellcheck: 'false',
			},
		});
		this.clearEl = this.el.createEl('button', {
			cls: 'clickable-icon ioto-pt-search__clear',
			attr: {
				type: 'button',
				'aria-label': t('periodTrace.search.clear'),
				title: t('periodTrace.search.clear'),
			},
		});
		setIcon(this.clearEl, 'x');
		this.clearEl.hidden = true;
		this.metaEl = this.el.createDiv({
			cls: 'ioto-pt-search__meta',
			attr: { 'aria-live': 'polite' },
		});
		this.metaEl.hidden = true;
		this.bindEvents();
	}

	setVisible(visible: boolean): void {
		this.el.hidden = !visible;
	}

	/** 仅外部清空时同步，避免打字 / 组字过程中被覆盖。 */
	setValue(value: string): void {
		if (this.inputEl.value === value) return;
		this.inputEl.value = value;
	}

	setMeta(text: string, show: boolean): void {
		if (this.metaEl.textContent !== text) {
			this.metaEl.textContent = text;
		}
		this.metaEl.hidden = !show;
	}

	setClearVisible(visible: boolean): void {
		this.clearEl.hidden = !visible;
	}

	focus(): void {
		this.inputEl.focus();
	}

	destroy(): void {
		this.clearDebounce();
		this.el.remove();
	}

	private bindEvents(): void {
		this.inputEl.addEventListener('input', () => {
			if (this.composing) return;
			this.scheduleDebounce();
		});
		this.inputEl.addEventListener('compositionstart', () => {
			this.composing = true;
			this.clearDebounce();
		});
		this.inputEl.addEventListener('compositionend', () => {
			this.composing = false;
			this.clearDebounce();
			this.ctx.setSearchQuery(this.inputEl.value);
		});
		this.inputEl.addEventListener('keydown', (event: KeyboardEvent) => {
			if (event.isComposing) return;
			if (event.key === 'Enter') {
				event.preventDefault();
				this.clearDebounce();
				this.ctx.setSearchQuery(this.inputEl.value);
				return;
			}
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				this.clearDebounce();
				this.inputEl.value = '';
				this.ctx.setSearchQuery('');
			}
		});
		this.clearEl.addEventListener('click', (event: MouseEvent) => {
			event.preventDefault();
			event.stopPropagation();
			this.clearDebounce();
			this.inputEl.value = '';
			this.ctx.setSearchQuery('');
			this.inputEl.focus();
		});
	}

	private scheduleDebounce(): void {
		this.clearDebounce();
		this.debounceTimer = window.setTimeout(() => {
			this.debounceTimer = null;
			this.ctx.setSearchQuery(this.inputEl.value);
		}, PERIOD_TRACE_SEARCH_DEBOUNCE_MS);
	}

	private clearDebounce(): void {
		if (this.debounceTimer !== null) {
			window.clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
	}
}
