/**
 * 时段轨迹视图头部：预设（宽屏 select / 窄屏 Menu）、字段切换、区间文案、摘要与动作。
 */

import { Menu, setIcon } from 'obsidian';

import { t, type TranslationKey } from '../../lang/helpter';
import {
	PERIOD_TRACE_PRESET_KEYS,
	encodePeriodTraceFilter,
	resolvePeriodTraceBounds,
	type PeriodTraceFilter,
	type PeriodTracePreset,
	type PeriodTraceSnapshot,
} from '../../tasks-center/period-trace-model';
import { shortDate, toLocalDateString } from '../../tasks-center/task-time-range';
import type { PeriodTraceViewContext } from './context';

const PRESET_LABEL_KEYS: Record<PeriodTracePreset, TranslationKey> = {
	'updated-today': 'periodTrace.time.today',
	'updated-calendar-week': 'periodTrace.time.calendarWeek',
	'updated-two-weeks': 'periodTrace.time.twoWeeks',
	'updated-month': 'periodTrace.time.month',
};

const CUSTOM_OPTION_VALUE = 'custom';

export interface PeriodTraceHeaderHandle {
	el: HTMLElement;
	update(): void;
}

function presetOptionValue(preset: PeriodTracePreset): string {
	return encodePeriodTraceFilter({ kind: 'preset', value: preset });
}

function rangeText(snapshot: PeriodTraceSnapshot | null, nowMs: number): string {
	if (!snapshot) return '';
	const { bounds } = snapshot;
	const start =
		bounds.startMs === undefined ? '' : shortDate(toLocalDateString(bounds.startMs), nowMs);
	const end =
		bounds.endMs === undefined ? '' : shortDate(toLocalDateString(bounds.endMs), nowMs);
	if (start && end) return `${start} – ${end}`;
	if (start) return `${start} –`;
	if (end) return `– ${end}`;
	return '';
}

function summaryText(
	snapshot: PeriodTraceSnapshot | null,
	ctx: PeriodTraceViewContext,
	nowMs: number,
): string {
	if (!snapshot) return '';
	const drill = ctx.getDrill();
	if (drill.level === 'project') {
		const project = snapshot.projects.find((p) => p.name === drill.project);
		if (project) {
			return t('periodTrace.summary.project', [
				project.name,
				String(project.tasks.length),
				String(project.inBoundsLinkCount),
				shortDate(toLocalDateString(project.lastActivityMs), nowMs),
			]);
		}
	}
	if (drill.level === 'task') {
		const project = snapshot.projects.find((p) => p.name === drill.project);
		const task = project?.tasks.find((item) => item.path === drill.task);
		if (task) {
			return t('periodTrace.summary.task', [
				task.title,
				String(task.inBoundsCount),
				String(task.outOfBoundsCount),
			]);
		}
	}
	const { summary } = snapshot;
	return `${t('periodTrace.summary', [
		String(summary.projectCount),
		String(summary.taskCount),
		String(summary.input),
		String(summary.output),
		String(summary.outcome),
	])} · ${t('periodTrace.summaryLinks', [String(summary.linkCount)])}`;
}

export function buildPeriodTraceHeader(
	root: HTMLElement,
	ctx: PeriodTraceViewContext,
): PeriodTraceHeaderHandle {
	const headerEl = root.createDiv({ cls: 'ioto-pt-header' });

	const topEl = headerEl.createDiv({ cls: 'ioto-pt-header__top' });
	topEl.createDiv({ cls: 'ioto-pt-header__title', text: t('periodTrace.view.title') });
	const summaryEl = topEl.createDiv({ cls: 'ioto-pt-summary' });

	const actionsEl = topEl.createDiv({ cls: 'ioto-pt-header__actions' });
	const refreshEl = actionsEl.createEl('button', {
		cls: 'ioto-pt-icon-btn',
		attr: { 'aria-label': t('periodTrace.refresh'), type: 'button' },
	});
	setIcon(refreshEl, 'refresh-cw');
	refreshEl.addEventListener('click', () => ctx.refresh());

	const controlsEl = headerEl.createDiv({ cls: 'ioto-pt-header__controls' });
	const presetLabelEl = controlsEl.createEl('label', { cls: 'ioto-pt-preset' });
	presetLabelEl.createSpan({
		cls: 'ioto-pt-preset__label',
		text: t('periodTrace.time.label'),
	});
	const selectEl = presetLabelEl.createEl('select', { cls: 'ioto-pt-preset__select' });
	selectEl.ariaLabel = t('periodTrace.time.label');
	for (const preset of PERIOD_TRACE_PRESET_KEYS) {
		selectEl.createEl('option', {
			text: t(PRESET_LABEL_KEYS[preset]),
			value: presetOptionValue(preset),
		});
	}
	selectEl.createEl('option', {
		text: t('periodTrace.time.custom'),
		value: CUSTOM_OPTION_VALUE,
	});
	selectEl.addEventListener('change', () => {
		if (selectEl.value === CUSTOM_OPTION_VALUE) {
			syncSelect(selectEl, ctx.getFilter());
			ctx.openTimeRangeEditor(selectEl);
			return;
		}
		const chosen = PERIOD_TRACE_PRESET_KEYS.find(
			(preset) => presetOptionValue(preset) === selectEl.value,
		);
		if (chosen) {
			ctx.setFilter({ kind: 'preset', value: chosen });
		}
	});

	const menuBtnEl = controlsEl.createEl('button', {
		cls: 'ioto-pt-preset__menu',
		attr: { 'aria-haspopup': 'menu', type: 'button' },
	});
	menuBtnEl.createSpan({ text: t('periodTrace.time.label') });
	const menuValueEl = menuBtnEl.createSpan({ cls: 'ioto-pt-preset__menu-value' });
	menuBtnEl.addEventListener('click', (event: MouseEvent) => {
		const menu = new Menu();
		const currentFilter = ctx.getFilter();
		for (const preset of PERIOD_TRACE_PRESET_KEYS) {
			menu.addItem((item) =>
				item
					.setTitle(t(PRESET_LABEL_KEYS[preset]))
					.setChecked(
						currentFilter.kind === 'preset' &&
							currentFilter.value === preset,
					)
					.onClick(() => ctx.setFilter({ kind: 'preset', value: preset })),
			);
		}
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t('periodTrace.time.custom'))
				.onClick(() => ctx.openTimeRangeEditor(menuBtnEl)),
		);
		menu.showAtMouseEvent(event);
	});

	const fieldGroupEl = controlsEl.createDiv({ cls: 'ioto-pt-field' });
	const fieldButtons = new Map<
		'created' | 'updated',
		HTMLButtonElement
	>();
	for (const field of ['updated', 'created'] as const) {
		const key =
			field === 'updated'
				? 'priorityQuadrant.time.fieldUpdated'
				: 'priorityQuadrant.time.fieldCreated';
		const btn = fieldGroupEl.createEl('button', {
			cls: 'ioto-pt-field__btn',
			text: t(key),
			attr: { type: 'button', 'data-field': field },
		});
		btn.addEventListener('click', () => ctx.setField(field));
		fieldButtons.set(field, btn);
	}

	const rangeEl = controlsEl.createSpan({ cls: 'ioto-pt-range-text' });
	const fieldBadgeEl = controlsEl.createSpan({ cls: 'ioto-pt-field-badge' });

	function syncSelect(selectElRef: HTMLSelectElement, filter: PeriodTraceFilter): void {
		selectElRef.value =
			filter.kind === 'custom'
				? CUSTOM_OPTION_VALUE
				: presetOptionValue(filter.value);
	}

	function update(): void {
		const nowMs = Date.now();
		const filter = ctx.getFilter();
		const snapshot = ctx.getSnapshot();
		const bounds = resolvePeriodTraceBounds(filter, nowMs);

		syncSelect(selectEl, filter);
		menuValueEl.setText(
			filter.kind === 'preset'
				? t(PRESET_LABEL_KEYS[filter.value])
				: t('periodTrace.time.custom'),
		);
		for (const [field, btn] of fieldButtons) {
			btn.toggleClass('is-active', bounds.field === field);
			btn.setAttribute('aria-pressed', bounds.field === field ? 'true' : 'false');
		}
		rangeEl.setText(
			rangeText(snapshot, nowMs) ||
				`${shortDate(toLocalDateString(bounds.startMs ?? nowMs), nowMs)} –`,
		);
		fieldBadgeEl.setText(
			t(
				bounds.field === 'created'
					? 'priorityQuadrant.time.fieldCreated'
					: 'priorityQuadrant.time.fieldUpdated',
			),
		);
		summaryEl.setText(summaryText(snapshot, ctx, nowMs));
	}

	update();
	return { el: headerEl, update };
}
