/**
 * 卡片动作区右栏的只读徽章渲染：把条目控制项（depends / agent / model /
 * fanout / turns / repeat / lite / pin）画成图标 + 文案。
 *
 * 从 `render-note.ts` 拆出（Phase 2），纯 DOM 渲染，无状态。
 */

import { setIcon } from 'obsidian';

import { t } from '../../lang/helpter';
import type { ControlKind, ControlToken } from '../../tasks-center/note-structure';

/** 控制项 → 图标名（Obsidian `setIcon` 语汇）。 */
function controlIcon(kind: ControlKind): string {
	switch (kind) {
		case 'depends':
			return 'link';
		case 'agent':
			return 'bot';
		case 'model':
			return 'cpu';
		case 'fanout':
			return 'git-fork';
		case 'turns':
			return 'refresh-cw';
		case 'repeat':
			return 'repeat';
		case 'lite':
			return 'feather';
		case 'pin':
			return 'pin';
		case 'systemPrompt':
			return 'sparkles';
		case 'promptFile':
			return 'file-text';
		default:
			return 'circle';
	}
}

/** 控制项 → 徽章文案（走 i18n，三语对齐）。 */
function controlLabel(control: ControlToken): string {
	switch (control.kind) {
		case 'depends':
			return Array.isArray(control.value)
				? t('view.iotoTaskView.badge.depends', [String(control.value.length)])
				: t('view.iotoTaskView.badge.dependsIndex', [
						String(control.value),
					]);
		case 'agent':
			return t('view.iotoTaskView.badge.agent', [String(control.value)]);
		case 'model':
			return t('view.iotoTaskView.badge.model', [String(control.value)]);
		case 'fanout':
			return control.value === true
				? t('view.iotoTaskView.badge.fanout')
				: t('view.iotoTaskView.badge.fanoutLimit', [
						String(control.value),
					]);
		case 'turns':
			return control.value === 0
				? t('view.iotoTaskView.badge.turnsUnlimited')
				: t('view.iotoTaskView.badge.turns', [String(control.value)]);
		case 'repeat':
			return t('view.iotoTaskView.badge.repeat');
		case 'lite':
			return t('view.iotoTaskView.badge.lite');
		case 'pin':
			return t('view.iotoTaskView.badge.pin');
		case 'systemPrompt':
			return t('view.iotoTaskView.badge.systemPrompt');
		case 'promptFile': {
			const raw = String(control.value);
			const name = raw.split('/').pop() ?? raw;
			return t('view.iotoTaskView.badge.promptFile', [name]);
		}
		default:
			return control.raw;
	}
}

/** 徽章 tooltip：depends 列全部笔记名，repeat / lite 带语义句，其余保留原文。 */
function controlTitle(control: ControlToken): string {
	if (control.kind === 'depends' && Array.isArray(control.value)) {
		return control.value.join('、');
	}
	if (control.kind === 'repeat') {
		return `${control.raw} — ${t('view.iotoTaskView.badge.repeatHint')}`;
	}
	if (control.kind === 'lite') {
		return `${control.raw} — ${t('view.iotoTaskView.badge.liteHint')}`;
	}
	if (control.kind === 'pin') {
		return `${control.raw} — ${t('view.iotoTaskView.badge.pinHint')}`;
	}
	if (control.kind === 'systemPrompt') {
		const summary = String(control.value).replace(/\\n/g, ' ');
		const clipped =
			summary.length > 80 ? `${summary.slice(0, 80)}…` : summary;
		return `${clipped} — ${t('view.iotoTaskView.badge.systemPromptHint')}`;
	}
	if (control.kind === 'promptFile') {
		return `${control.raw} — ${t('view.iotoTaskView.badge.promptFileHint')}`;
	}
	return control.raw;
}

/**
 * 把控制项渲染成动作区里的只读徽章（v1）。
 * 同一行同时有 `[model:: …]` 与 `#ioto/model/…` 时只显示优先级高者，但两者都
 * 保留在 `controls` 里供写回（[[Plan-20261003-162429]] §5.2）。
 */
export function renderControlBadges(
	containerEl: HTMLElement,
	controls: ControlToken[],
): void {
	const hasInlineModel = controls.some(
		(control) =>
			control.kind === 'model' && control.raw.startsWith('[model'),
	);

	for (const control of controls) {
		if (
			control.kind === 'model' &&
			!control.raw.startsWith('[model') &&
			hasInlineModel
		) {
			continue;
		}

		const badgeEl = containerEl.createSpan({
			cls: 'ioto-task-view__badge',
			attr: {
				'data-kind': control.kind,
				title: controlTitle(control),
			},
		});
		const iconEl = badgeEl.createSpan({
			cls: 'ioto-task-view__badge-icon',
		});
		setIcon(iconEl, controlIcon(control.kind));
		badgeEl.createSpan({
			cls: 'ioto-task-view__badge-label',
			text: controlLabel(control),
		});
	}
}
