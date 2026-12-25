/**
 * 时段轨迹三层折叠树渲染：项目（默认展开）→ 任务（默认折叠）→ 四类关联 chip。
 *
 * 只读：不注册拖拽、不勾选任务、不改优先级。事件用容器委托，重建不丢监听。
 */

import { setIcon } from 'obsidian';

import { t, type TranslationKey } from '../../lang/helpter';
import {
	PERIOD_TRACE_CATEGORIES,
	collapseOutOfBounds,
	type PeriodTraceCategory,
	type PeriodTraceLink,
	type PeriodTraceSnapshot,
	type PeriodTraceTaskNode,
} from '../../tasks-center/period-trace-model';
import type { PeriodTraceViewContext } from './context';

const CATEGORY_LABEL_KEYS: Record<PeriodTraceCategory, TranslationKey> = {
	input: 'periodTrace.category.input',
	output: 'periodTrace.category.output',
	outcome: 'periodTrace.category.outcome',
	other: 'periodTrace.category.other',
};

const TYPE_LABEL_KEYS: Record<'date' | 'plan' | 'normal', TranslationKey> = {
	date: 'periodTrace.type.date',
	plan: 'periodTrace.type.plan',
	normal: 'periodTrace.type.normal',
};

function typeLabel(taskType: string | undefined): string {
	if (taskType === 'date' || taskType === 'plan') {
		return t(TYPE_LABEL_KEYS[taskType]);
	}
	return t(TYPE_LABEL_KEYS.normal);
}

function addChip(parent: HTMLElement, link: PeriodTraceLink): void {
	const chipEl = parent.createSpan({
		cls: 'ioto-pt-chip',
		attr: {
			'data-pt-open': link.path,
			'data-pt-kind': link.kind,
			role: 'link',
			tabindex: '0',
		},
	});
	chipEl.createSpan({
		cls: 'ioto-pt-chip__title',
		text: link.alias ? `${link.title} (${link.alias})` : link.title,
	});
}

function renderTask(
	parent: HTMLElement,
	task: PeriodTraceTaskNode,
	ctx: PeriodTraceViewContext,
): void {
	const expanded = ctx.isTaskExpanded(task.path);
	const taskEl = parent.createDiv({ cls: 'ioto-pt-task' });
	taskEl.dataset.taskPath = task.path;
	taskEl.dataset.taskInBounds = task.taskInBounds ? 'true' : 'false';

	const headerEl = taskEl.createEl('button', {
		cls: 'ioto-pt-task__header',
		attr: {
			type: 'button',
			'aria-expanded': expanded ? 'true' : 'false',
			'data-pt-action': 'toggle-task',
			'data-task': task.path,
		},
	});
	const caretEl = headerEl.createSpan({ cls: 'ioto-pt-caret' });
	setIcon(caretEl, expanded ? 'chevron-down' : 'chevron-right');
	headerEl.createSpan({
		cls: 'ioto-pt-task__type',
		text: typeLabel(task.taskType),
	});

	headerEl.createSpan({
		cls: 'ioto-pt-task__title',
		text: task.title,
		attr: {
			'data-pt-open': task.path,
			'data-pt-kind': 'task',
			role: 'link',
			tabindex: '0',
		},
	});

	const badgesEl = headerEl.createSpan({ cls: 'ioto-pt-task__badges' });
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const links = task.links[category];
		if (links.length === 0) continue;
		badgesEl.createSpan({
			cls: `ioto-pt-badge ioto-pt-badge--${category}`,
			text: String(links.length),
			attr: {
				'aria-label': `${t(CATEGORY_LABEL_KEYS[category])} ${links.length}`,
			},
		});
	}
	if (task.outOfBoundsCount > 0) {
		badgesEl.createSpan({
			cls: 'ioto-pt-task__out',
			text: `+${task.outOfBoundsCount}`,
		});
	}

	if (!expanded) return;

	const contentEl = taskEl.createDiv({ cls: 'ioto-pt-task__content' });
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const allLinks = task.links[category];
		if (allLinks.length === 0) continue;
		const outOfBounds = allLinks.filter((link) => !link.inBounds).length;
		const expandedMore = ctx.isOutOfBoundsExpanded(task.path, category);
		const visible = collapseOutOfBounds(allLinks, expandedMore);
		if (visible.length === 0 && outOfBounds === 0) continue;

		const sectionEl = contentEl.createDiv({
			cls: `ioto-pt-section ioto-pt-section--${category}`,
		});
		const sectionHeaderEl = sectionEl.createDiv({ cls: 'ioto-pt-section__header' });
		sectionHeaderEl.createSpan({
			cls: 'ioto-pt-section__title',
			text: t(CATEGORY_LABEL_KEYS[category]),
		});
		sectionHeaderEl.createSpan({
			cls: 'ioto-pt-section__count',
			text: String(visible.length),
		});

		const chipsEl = sectionEl.createDiv({ cls: 'ioto-pt-chips' });
		for (const link of visible) addChip(chipsEl, link);

		if (outOfBounds > 0) {
			const moreEl = sectionEl.createEl('button', {
				cls: 'ioto-pt-section__more',
				text: expandedMore
					? t('periodTrace.link.hideOutOfBounds')
					: t('periodTrace.link.moreOutOfBounds', [String(outOfBounds)]),
				attr: {
					type: 'button',
					'data-pt-action': 'toggle-more',
					'data-task': task.path,
					'data-category': category,
				},
			});
			moreEl.setAttribute('aria-expanded', expandedMore ? 'true' : 'false');
		}
	}
}

export function renderPeriodTraceTree(
	bodyEl: HTMLElement,
	snapshot: PeriodTraceSnapshot | null,
	ctx: PeriodTraceViewContext,
): void {
	bodyEl.empty();
	if (!snapshot) {
		bodyEl.createDiv({
			cls: 'ioto-pt-empty',
			text: t('periodTrace.empty'),
		});
		return;
	}
	if (snapshot.projects.length === 0) {
		bodyEl.createDiv({
			cls: 'ioto-pt-empty',
			text: t('periodTrace.empty'),
		});
		return;
	}

	for (const project of snapshot.projects) {
		const collapsed = ctx.isProjectCollapsed(project.name);
		const projectEl = bodyEl.createDiv({ cls: 'ioto-pt-project' });
		const headerEl = projectEl.createEl('button', {
			cls: 'ioto-pt-project__header',
			attr: {
				type: 'button',
				'aria-expanded': collapsed ? 'false' : 'true',
				'data-pt-action': 'toggle-project',
				'data-project': project.name,
			},
		});
		const caretEl = headerEl.createSpan({ cls: 'ioto-pt-caret' });
		setIcon(caretEl, collapsed ? 'chevron-right' : 'chevron-down');
		headerEl.createSpan({
			cls: 'ioto-pt-project__name',
			text: project.name,
		});
		headerEl.createSpan({
			cls: 'ioto-pt-project__meta',
			text: `${project.inBoundsTaskCount} · ${project.inBoundsLinkCount}`,
		});

		if (collapsed) continue;
		const contentEl = projectEl.createDiv({ cls: 'ioto-pt-project__content' });
		for (const task of project.tasks) renderTask(contentEl, task, ctx);
	}
}
