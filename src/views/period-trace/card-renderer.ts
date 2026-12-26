/**
 * 时段轨迹三级卡片下钻渲染（[[Plan-20261225-230909]] §3.3）：
 * L1 项目卡片墙 → L2 单项目任务卡片 → L3 单任务四分类 chip + 面包屑/返回。
 *
 * 只读：不注册拖拽、不勾选任务、不改优先级。事件用容器委托，重建不丢监听。
 */

import { setIcon } from 'obsidian';

import { t, type TranslationKey } from '../../lang/helpter';
import {
	PERIOD_TRACE_CATEGORIES,
	buildPeriodTraceProjectCard,
	resolvePeriodTraceLinkCategory,
	splitPeriodTraceLinks,
	type PeriodTraceCategory,
	type PeriodTraceDrill,
	type PeriodTraceLink,
	type PeriodTraceProjectNode,
	type PeriodTraceSnapshot,
	type PeriodTraceTaskNode,
} from '../../tasks-center/period-trace-model';
import { shortDate, toLocalDateString } from '../../tasks-center/task-time-range';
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

function folderLabel(link: PeriodTraceLink): string {
	const slash = link.path.lastIndexOf('/');
	return slash < 0 ? '' : link.path.slice(0, slash);
}

function formatLocalDateTime(ms: number): string {
	const date = new Date(ms);
	const hh = String(date.getHours()).padStart(2, '0');
	const mm = String(date.getMinutes()).padStart(2, '0');
	return `${toLocalDateString(ms)} ${hh}:${mm}`;
}

function findProject(
	snapshot: PeriodTraceSnapshot,
	name: string,
): PeriodTraceProjectNode | undefined {
	return snapshot.projects.find((project) => project.name === name);
}

function findTask(
	project: PeriodTraceProjectNode,
	path: string,
): PeriodTraceTaskNode | undefined {
	return project.tasks.find((task) => task.path === path);
}

function renderBreadcrumb(
	parent: HTMLElement,
	drill: PeriodTraceDrill,
	snapshot: PeriodTraceSnapshot,
): void {
	const barEl = parent.createDiv({ cls: 'ioto-pt-breadcrumb' });
	if (drill.level === 'projects') {
		barEl.createSpan({
			cls: 'ioto-pt-breadcrumb__item is-current',
			text: t('periodTrace.breadcrumb.all'),
			attr: { 'aria-current': 'page' },
		});
		return;
	}

	barEl.createEl('button', {
		cls: 'ioto-pt-breadcrumb__home',
		text: t('periodTrace.breadcrumb.all'),
		attr: { type: 'button', 'data-pt-action': 'home' },
	});
	barEl.createSpan({ cls: 'ioto-pt-breadcrumb__sep', text: '›' });
	if (drill.level === 'project') {
		barEl.createSpan({
			cls: 'ioto-pt-breadcrumb__item is-current',
			text: drill.project,
			attr: { 'aria-current': 'page', title: drill.project },
		});
	} else {
		const project = findProject(snapshot, drill.project);
		const task = project ? findTask(project, drill.task) : undefined;
		barEl.createEl('button', {
			cls: 'ioto-pt-breadcrumb__link',
			text: drill.project,
			attr: {
				type: 'button',
				'data-pt-action': 'project',
				'data-pt-project': drill.project,
				title: drill.project,
			},
		});
		barEl.createSpan({ cls: 'ioto-pt-breadcrumb__sep', text: '›' });
		const taskLabel = task?.title ?? drill.task;
		barEl.createSpan({
			cls: 'ioto-pt-breadcrumb__item is-current',
			text: taskLabel,
			attr: { 'aria-current': 'page', title: taskLabel },
		});
	}
	barEl.createEl('button', {
		cls: 'ioto-pt-breadcrumb__back',
		text: t('periodTrace.nav.back'),
		attr: { type: 'button', 'data-pt-action': 'back' },
	});
}

function renderBadges(
	parent: HTMLElement,
	counts: Record<PeriodTraceCategory, number>,
	outOfBoundsCount?: number,
): void {
	const badgesEl = parent.createDiv({ cls: 'ioto-pt-card__badges' });
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const count = counts[category];
		if (count === 0) continue;
		badgesEl.createSpan({
			cls: `ioto-pt-badge ioto-pt-badge--${category}`,
			text: String(count),
			attr: {
				'aria-label': `${t(CATEGORY_LABEL_KEYS[category])} ${count}`,
			},
		});
	}
	if (outOfBoundsCount && outOfBoundsCount > 0) {
		badgesEl.createSpan({
			cls: 'ioto-pt-task__out',
			text: `+${outOfBoundsCount}`,
		});
	}
}

function renderProjectWall(
	bodyEl: HTMLElement,
	snapshot: PeriodTraceSnapshot,
	nowMs: number,
): void {
	if (snapshot.projects.length === 0) {
		bodyEl.createDiv({ cls: 'ioto-pt-empty', text: t('periodTrace.empty') });
		return;
	}
	const gridEl = bodyEl.createDiv({ cls: 'ioto-pt-project-grid' });
	for (const project of snapshot.projects) {
		const card = buildPeriodTraceProjectCard(project);
		const representativePath = project.tasks[0]?.path;
		const cardEl = gridEl.createEl('button', {
			cls: 'ioto-pt-project-card',
			attr: {
				type: 'button',
				'data-pt-drill': 'project',
				'data-pt-name': project.name,
				...(representativePath
					? { 'data-pt-path': representativePath, 'data-pt-kind': 'task' }
					: {}),
			},
		});
		cardEl.createDiv({
			cls: 'ioto-pt-project-card__name',
			text: project.name,
		});

		const metricsEl = cardEl.createDiv({ cls: 'ioto-pt-project-card__metrics' });
		const primaryEl = metricsEl.createDiv({ cls: 'ioto-pt-project-card__metric' });
		primaryEl.createSpan({
			cls: 'ioto-pt-project-card__metric-value',
			text: String(card.inBoundsTaskCount),
		});
		primaryEl.createSpan({
			cls: 'ioto-pt-project-card__metric-label',
			text: t('periodTrace.metric.tasksInPeriod'),
		});
		metricsEl.createSpan({
			cls: 'ioto-pt-project-card__meta-item',
			text: `${t('periodTrace.metric.lastUpdated')} ${shortDate(toLocalDateString(card.lastActivityMs), nowMs)}`,
			attr: { title: formatLocalDateTime(card.lastActivityMs) },
		});

		const statsEl = cardEl.createDiv({ cls: 'ioto-pt-project-card__stats' });
		for (const category of PERIOD_TRACE_CATEGORIES) {
			const count = card.categoryCounts[category];
			const statEl = statsEl.createDiv({
				cls: `ioto-pt-stat ioto-pt-stat--${category}${count === 0 ? ' is-zero' : ''}`,
			});
			statEl.createSpan({
				cls: 'ioto-pt-stat__value',
				text: String(count),
			});
			statEl.createSpan({
				cls: 'ioto-pt-stat__label',
				text: t(CATEGORY_LABEL_KEYS[category]),
			});
		}

		if (card.taskCount !== card.inBoundsTaskCount) {
			cardEl.createDiv({
				cls: 'ioto-pt-project-card__foot',
				text: t('periodTrace.metric.taskFilesTotal', [String(card.taskCount)]),
			});
		}
	}
}

function renderTaskCards(
	bodyEl: HTMLElement,
	project: PeriodTraceProjectNode,
	nowMs: number,
): void {
	bodyEl.createDiv({
		cls: 'ioto-pt-summary-bar',
		text: t('periodTrace.summary.project', [
			project.name,
			String(project.tasks.length),
			String(project.inBoundsLinkCount),
			shortDate(toLocalDateString(project.lastActivityMs), nowMs),
		]),
	});
	if (project.tasks.length === 0) {
		bodyEl.createDiv({
			cls: 'ioto-pt-empty',
			text: t('periodTrace.empty.project'),
		});
		return;
	}

	const gridEl = bodyEl.createDiv({ cls: 'ioto-pt-task-grid' });
	for (const task of project.tasks) {
		const cardEl = gridEl.createDiv({
			cls: 'ioto-pt-task-card',
			attr: {
				role: 'button',
				tabindex: '0',
				'data-pt-drill': 'task',
				'data-pt-path': task.path,
				'data-pt-name': task.title,
				'data-pt-project': project.name,
				'data-pt-kind': 'task',
			},
		});
		const topEl = cardEl.createDiv({ cls: 'ioto-pt-task-card__top' });
		topEl.createSpan({
			cls: 'ioto-pt-task__type',
			text: typeLabel(task.taskType),
		});
		topEl.createSpan({
			cls: 'ioto-pt-task-card__date',
			text: shortDate(toLocalDateString(task.mtime), nowMs),
		});
		const openBtn = topEl.createEl('button', {
			cls: 'ioto-pt-icon-btn ioto-pt-task-card__open',
			attr: {
				type: 'button',
				'data-pt-open': task.path,
				'data-pt-kind': 'task',
				'aria-label': t('periodTrace.card.openFile'),
				title: t('periodTrace.card.openFile'),
			},
		});
		setIcon(openBtn, 'external-link');

		cardEl.createDiv({
			cls: 'ioto-pt-task-card__title',
			text: task.title,
		});

		const counts = {} as Record<PeriodTraceCategory, number>;
		for (const category of PERIOD_TRACE_CATEGORIES) {
			counts[category] = task.links[category].length;
		}
		renderBadges(cardEl, counts, task.outOfBoundsCount);
	}
}

function renderLinkRow(
	parent: HTMLElement,
	link: PeriodTraceLink,
	nowMs: number,
): void {
	const rowEl = parent.createSpan({
		cls: 'ioto-pt-link-row',
		attr: {
			'data-pt-open': link.path,
			'data-pt-kind': link.kind,
			role: 'link',
			tabindex: '0',
		},
	});
	const folder = folderLabel(link);
	const alias = link.alias ?? '';
	const date = shortDate(toLocalDateString(link.mtime), nowMs);
	rowEl.createSpan({
		cls: 'ioto-pt-link-row__title',
		text: link.title,
		attr: { title: link.title },
	});
	rowEl.createSpan({
		cls: 'ioto-pt-link-row__alias',
		text: alias,
		attr: alias ? { title: alias } : {},
	});
	rowEl.createSpan({
		cls: 'ioto-pt-link-row__folder',
		text: folder,
		attr: folder ? { title: folder } : {},
	});
	rowEl.createSpan({
		cls: 'ioto-pt-link-row__date',
		text: date,
		attr: { title: formatLocalDateTime(link.mtime) },
	});
}

function renderLinkList(
	parent: HTMLElement,
	links: readonly PeriodTraceLink[],
	nowMs: number,
	oob = false,
): void {
	const listEl = parent.createDiv({
		cls: `ioto-pt-link-list${oob ? ' is-out-of-bounds' : ''}`,
	});
	for (const link of links) renderLinkRow(listEl, link, nowMs);
}

function renderTaskLinks(
	bodyEl: HTMLElement,
	task: PeriodTraceTaskNode,
	ctx: PeriodTraceViewContext,
	nowMs: number,
): void {
	bodyEl.createDiv({
		cls: 'ioto-pt-summary-bar',
		text: t('periodTrace.summary.task', [
			task.title,
			String(task.inBoundsCount),
			String(task.outOfBoundsCount),
		]),
	});

	let totalLinks = 0;
	for (const category of PERIOD_TRACE_CATEGORIES) {
		totalLinks += task.links[category].length;
	}
	if (totalLinks === 0) {
		bodyEl.createDiv({
			cls: 'ioto-pt-empty',
			text: t('periodTrace.empty.task'),
		});
		return;
	}

	const taskEl = bodyEl.createDiv({ cls: 'ioto-pt-task' });
	taskEl.dataset.taskPath = task.path;
	taskEl.dataset.taskInBounds = task.taskInBounds ? 'true' : 'false';
	const contentEl = taskEl.createDiv({ cls: 'ioto-pt-task__content' });

	const selected = resolvePeriodTraceLinkCategory(
		task.links,
		ctx.getSelectedLinkCategory(),
	);
	const tabsEl = contentEl.createDiv({
		cls: 'ioto-pt-tabs',
		attr: { role: 'tablist' },
	});
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const count = task.links[category].length;
		const isSelected = category === selected;
		const tabEl = tabsEl.createEl('button', {
			cls: `ioto-pt-tab ioto-pt-tab--${category}${isSelected ? ' is-active' : ''}${count === 0 ? ' is-empty' : ''}`,
			attr: {
				type: 'button',
				role: 'tab',
				'data-pt-action': 'select-category',
				'data-category': category,
				'aria-selected': isSelected ? 'true' : 'false',
				'aria-label': `${t(CATEGORY_LABEL_KEYS[category])} ${count}`,
			},
		});
		if (count === 0) tabEl.disabled = true;
		tabEl.createSpan({
			cls: 'ioto-pt-tab__label',
			text: t(CATEGORY_LABEL_KEYS[category]),
		});
		tabEl.createSpan({
			cls: 'ioto-pt-tab__count',
			text: String(count),
		});
	}

	const panelEl = contentEl.createDiv({
		cls: 'ioto-pt-tab-panel',
		attr: { 'data-category': selected },
	});
	const { inBounds, outOfBounds } = splitPeriodTraceLinks(
		task.links[selected],
	);
	if (inBounds.length > 0) {
		renderLinkList(panelEl, inBounds, nowMs);
	} else {
		panelEl.createDiv({
			cls: 'ioto-pt-link-empty',
			text: t('periodTrace.link.noneInPeriod'),
		});
	}

	if (outOfBounds.length > 0) {
		const oobEl = panelEl.createDiv({ cls: 'ioto-pt-oob' });
		const expanded = ctx.isOutOfBoundsExpanded(task.path, selected);
		const moreEl = oobEl.createEl('button', {
			cls: 'ioto-pt-oob__toggle',
			text: expanded
				? t('periodTrace.link.hideOutOfBounds')
				: t('periodTrace.link.moreOutOfBounds', [String(outOfBounds.length)]),
			attr: {
				type: 'button',
				'data-pt-action': 'toggle-more',
				'data-task': task.path,
				'data-category': selected,
			},
		});
		moreEl.setAttribute('aria-expanded', expanded ? 'true' : 'false');
		if (expanded) renderLinkList(oobEl, outOfBounds, nowMs, true);
	}
}

export function renderPeriodTraceCards(
	bodyEl: HTMLElement,
	snapshot: PeriodTraceSnapshot | null,
	ctx: PeriodTraceViewContext,
): void {
	bodyEl.empty();
	const drill = ctx.getDrill();
	bodyEl.dataset.drillLevel = drill.level;
	if (!snapshot || snapshot.projects.length === 0) {
		bodyEl.createDiv({ cls: 'ioto-pt-empty', text: t('periodTrace.empty') });
		return;
	}
	renderBreadcrumb(bodyEl, drill, snapshot);
	const nowMs = Date.now();
	if (drill.level === 'projects') {
		renderProjectWall(bodyEl, snapshot, nowMs);
		return;
	}
	const project = findProject(snapshot, drill.project);
	if (!project) {
		renderProjectWall(bodyEl, snapshot, nowMs);
		return;
	}
	if (drill.level === 'project') {
		renderTaskCards(bodyEl, project, nowMs);
		return;
	}
	const task = findTask(project, drill.task);
	if (!task) {
		renderTaskCards(bodyEl, project, nowMs);
		return;
	}
	renderTaskLinks(bodyEl, task, ctx, nowMs);
}
