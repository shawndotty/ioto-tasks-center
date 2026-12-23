import { Notice } from 'obsidian';

import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import type { CustomTaskFilterTabConfig } from '../../settings-types';
import {
	getCustomTabDropPosition,
	reorderCustomTaskFilterTabs,
	type TaskFilterTab,
} from '../task-filter-tabs';
import { isCustomTaskFilterTabId } from '../task-custom-filter';

let draggedTabKey: string | null = null;
let lastDragEndedAt = 0;

export function shouldSuppressTaskTabClick(now: number = Date.now()): boolean {
	return lastDragEndedAt > 0 && now - lastDragEndedAt < 200;
}

function setElClass(
	el: HTMLElement,
	cls: string,
	on: boolean,
): void {
	const target = el as HTMLElement & {
		toggleClass?: (className: string, force: boolean) => void;
	};
	if (typeof target.toggleClass === 'function') {
		target.toggleClass(cls, on);
	} else {
		target.classList.toggle(cls, on);
	}
}

function clearDropIndicators(tabListEl: HTMLElement): void {
	for (const child of Array.from(tabListEl.children)) {
		setElClass(child as HTMLElement, 'is-drop-before', false);
		setElClass(child as HTMLElement, 'is-drop-after', false);
	}
}

function clearAllTabDragClasses(tabListEl: HTMLElement): void {
	clearDropIndicators(tabListEl);
	for (const child of Array.from(tabListEl.children)) {
		setElClass(child as HTMLElement, 'is-dragging', false);
	}
}

function persistReorder(
	view: IOTOTasksCenterView,
	next: CustomTaskFilterTabConfig[],
): void {
	void view.updateCustomTaskFilterTabs(next).catch((err: unknown) => {
		new Notice(err instanceof Error ? err.message : String(err));
	});
}

export function bindCustomTaskTabDrag(
	view: IOTOTasksCenterView,
	tabButtonEl: HTMLElement,
	tabListEl: HTMLElement,
	tabKey: TaskFilterTab,
): void {
	if (!isCustomTaskFilterTabId(tabKey)) {
		return;
	}
	tabButtonEl.draggable = true;

	tabButtonEl.addEventListener('dragstart', (event) => {
		draggedTabKey = tabKey;
		lastDragEndedAt = 0;
		setElClass(tabButtonEl, 'is-dragging', true);
		if (event.dataTransfer) {
			event.dataTransfer.setData('text/plain', tabKey);
			event.dataTransfer.effectAllowed = 'move';
		}
	});

	tabButtonEl.addEventListener('dragover', (event) => {
		if (
			!draggedTabKey ||
			draggedTabKey === tabKey ||
			!isCustomTaskFilterTabId(tabKey)
		) {
			return;
		}
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'move';
		}
		const rect = tabButtonEl.getBoundingClientRect();
		const pos = getCustomTabDropPosition(event.clientX, rect.left, rect.width);
		clearDropIndicators(tabListEl);
		setElClass(
			tabButtonEl,
			pos === 'before' ? 'is-drop-before' : 'is-drop-after',
			true,
		);

		const listRect = tabListEl.getBoundingClientRect();
		if (event.clientX - listRect.left < 40) {
			tabListEl.scrollLeft = (tabListEl.scrollLeft || 0) - 12;
		} else if (listRect.right - event.clientX < 40) {
			tabListEl.scrollLeft = (tabListEl.scrollLeft || 0) + 12;
		}
	});

	tabButtonEl.addEventListener('dragleave', () => {
		setElClass(tabButtonEl, 'is-drop-before', false);
		setElClass(tabButtonEl, 'is-drop-after', false);
	});

	tabButtonEl.addEventListener('drop', (event) => {
		event.preventDefault();
		const fromKey = draggedTabKey;
		const rect = tabButtonEl.getBoundingClientRect();
		const pos = getCustomTabDropPosition(event.clientX, rect.left, rect.width);
		const current = view.getCustomTaskFilterTabs();
		const next =
			fromKey && fromKey !== tabKey
				? reorderCustomTaskFilterTabs(current, fromKey, tabKey, pos)
				: current;

		clearAllTabDragClasses(tabListEl);
		draggedTabKey = null;
		lastDragEndedAt = Date.now();

		if (
			!fromKey ||
			fromKey === tabKey ||
			JSON.stringify(next) === JSON.stringify(current)
		) {
			return;
		}
		persistReorder(view, next);
	});

	tabButtonEl.addEventListener('dragend', () => {
		clearAllTabDragClasses(tabListEl);
		draggedTabKey = null;
		lastDragEndedAt = Date.now();
	});
}
