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
	collectInBoundsLinkPaths,
	resolvePeriodTraceLinkCategory,
	splitPeriodTraceLinks,
	timeByField,
	type PeriodTraceCategory,
	type PeriodTraceDrill,
	type PeriodTraceLink,
	type PeriodTraceProjectNode,
	type PeriodTraceSnapshot,
	type PeriodTraceTaskNode,
} from '../../tasks-center/period-trace-model';
import {
	applySearchHighlight,
	compileSearchTokens,
	tokenizeQuery,
} from '../../tasks-center/search-highlight';
import {
	countPeriodTraceLinkMatches,
	extractPeriodTraceSnippet,
	filterPeriodTraceLinks,
	filterPeriodTraceTasks,
	hasPeriodTraceQuery,
	matchesPeriodTraceLinkWithoutBody,
	matchesPeriodTraceTaskWithoutBody,
} from '../../tasks-center/period-trace-search';
import { shortDate, toLocalDateString } from '../../tasks-center/task-time-range';
import type { PeriodTraceViewContext } from './context';

export interface PeriodTraceRenderSummary {
	searchVisible: boolean;
	matched: number;
	total: number;
	clearVisible: boolean;
}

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
			cls: 'ioto-pt-project-card__total',
			text: t('periodTrace.metric.taskFilesTotal', [String(card.totalTaskCount)]),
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

		cardEl.createDiv({
			cls: 'ioto-pt-project-card__foot',
			text: `${t('periodTrace.metric.lastUpdated')} ${shortDate(toLocalDateString(card.lastActivityMs), nowMs)}`,
			attr: { title: formatLocalDateTime(card.lastActivityMs) },
		});
	}
}

function renderSearchEmpty(parent: HTMLElement, message: string): void {
	const emptyEl = parent.createDiv({ cls: 'ioto-pt-empty', text: message });
	emptyEl.createEl('button', {
		cls: 'ioto-pt-search-clear',
		text: t('periodTrace.search.clear'),
		attr: { type: 'button', 'data-pt-action': 'clear-search' },
	});
}

function renderTaskCards(
	listEl: HTMLElement,
	project: PeriodTraceProjectNode,
	ctx: PeriodTraceViewContext,
	nowMs: number,
): PeriodTraceRenderSummary {
	const query = ctx.getSearchQuery();
	const tokens = tokenizeQuery(query);
	const compiled = compileSearchTokens(tokens);
	const queryActive = tokens.length > 0;
	listEl.createDiv({
		cls: 'ioto-pt-summary-bar',
		text: t('periodTrace.summary.project', [
			project.name,
			String(project.tasks.length),
			String(project.inBoundsLinkCount),
			shortDate(toLocalDateString(project.lastActivityMs), nowMs),
			String(collectInBoundsLinkPaths(project).size),
		]),
	});
	if (project.tasks.length === 0) {
		listEl.createDiv({
			cls: 'ioto-pt-empty',
			text: t('periodTrace.empty.project'),
		});
		return {
			searchVisible: true,
			matched: 0,
			total: 0,
			clearVisible: hasPeriodTraceQuery(query),
		};
	}

	const filtered = queryActive
		? filterPeriodTraceTasks(project.tasks, (path) => ctx.getBody(path), query)
		: { items: project.tasks, matched: project.tasks.length, total: project.tasks.length };

	if (queryActive && filtered.items.length === 0) {
		if (ctx.isBodyIndexing()) {
			listEl.createDiv({
				cls: 'ioto-pt-empty',
				text: t('periodTrace.search.indexing'),
			});
		} else {
			renderSearchEmpty(
				listEl,
				t('periodTrace.search.emptyTasks', [query.trim()]),
			);
		}
		return {
			searchVisible: true,
			matched: 0,
			total: project.tasks.length,
			clearVisible: true,
		};
	}

	const gridEl = listEl.createDiv({ cls: 'ioto-pt-task-grid' });
	const field = ctx.getField();
	for (const task of filtered.items) {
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
				'data-task-in-bounds': task.taskInBounds ? 'true' : 'false',
			},
		});
		cardEl.toggleClass('is-task-in-bounds', task.taskInBounds);
		cardEl.toggleClass('is-link-only', !task.taskInBounds && task.inBoundsCount > 0);
		const topEl = cardEl.createDiv({ cls: 'ioto-pt-task-card__top' });
		topEl.createSpan({
			cls: 'ioto-pt-task__type',
			text: typeLabel(task.taskType),
		});
		const fileDateMs = timeByField(task, field);
		topEl.createSpan({
			cls: 'ioto-pt-task-card__date',
			text: shortDate(toLocalDateString(fileDateMs), nowMs),
			attr: {
				title: `${t('periodTrace.card.fileDate')} ${formatLocalDateTime(fileDateMs)}`,
			},
		});
		topEl.createSpan({
			cls: `ioto-pt-task-card__activity ${task.taskInBounds ? 'is-task' : 'is-link'}`,
			text: task.taskInBounds
				? t('periodTrace.card.taskInPeriod')
				: t('periodTrace.card.linkOnly', [String(task.inBoundsCount)]),
			attr: { title: formatLocalDateTime(task.lastActivityMs) },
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

		const titleEl = cardEl.createDiv({
			cls: 'ioto-pt-task-card__title',
			text: task.title,
		});
		if (queryActive) applySearchHighlight(titleEl, tokens);
		if (queryActive && !matchesPeriodTraceTaskWithoutBody(task, compiled)) {
			const body = ctx.getBody(task.path);
			const snippet = body !== undefined
				? extractPeriodTraceSnippet(body, tokens)
				: null;
			if (snippet !== null) {
				const snippetEl = cardEl.createDiv({
					cls: 'ioto-pt-task-card__snippet ioto-pt-snippet',
					text: snippet,
					attr: { title: snippet },
				});
				applySearchHighlight(snippetEl, tokens);
			}
		}

		const counts = {} as Record<PeriodTraceCategory, number>;
		for (const category of PERIOD_TRACE_CATEGORIES) {
			counts[category] = task.links[category].filter(
				(link) => link.inBounds,
			).length;
		}
		renderBadges(cardEl, counts, task.outOfBoundsCount);
	}
	return {
		searchVisible: true,
		matched: filtered.items.length,
		total: project.tasks.length,
		clearVisible: queryActive,
	};
}

function renderLinkRow(
	parent: HTMLElement,
	link: PeriodTraceLink,
	nowMs: number,
	tokens: readonly string[],
	ctx: PeriodTraceViewContext,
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
	const titleEl = rowEl.createSpan({
		cls: 'ioto-pt-link-row__title',
		text: link.title,
		attr: { title: link.title },
	});
	const aliasEl = rowEl.createSpan({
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
	if (tokens.length === 0) return;
	applySearchHighlight(titleEl, tokens);
	applySearchHighlight(aliasEl, tokens);
	const compiled = compileSearchTokens(tokens);
	if (matchesPeriodTraceLinkWithoutBody(link, compiled)) return;
	const body = ctx.getBody(link.path);
	const snippet = body !== undefined
		? extractPeriodTraceSnippet(body, tokens)
		: null;
	if (snippet === null) return;
	const snippetEl = rowEl.createSpan({
		cls: 'ioto-pt-link-row__snippet ioto-pt-snippet',
		text: snippet,
		attr: { title: snippet },
	});
	applySearchHighlight(snippetEl, tokens);
}

function renderLinkList(
	parent: HTMLElement,
	links: readonly PeriodTraceLink[],
	nowMs: number,
	tokens: readonly string[],
	ctx: PeriodTraceViewContext,
	oob = false,
): void {
	const listEl = parent.createDiv({
		cls: `ioto-pt-link-list${oob ? ' is-out-of-bounds' : ''}`,
	});
	for (const link of links) renderLinkRow(listEl, link, nowMs, tokens, ctx);
}

function renderTaskLinks(
	listEl: HTMLElement,
	task: PeriodTraceTaskNode,
	ctx: PeriodTraceViewContext,
	nowMs: number,
): PeriodTraceRenderSummary {
	listEl.createDiv({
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
	const query = ctx.getSearchQuery();
	const tokens = tokenizeQuery(query);
	const queryActive = tokens.length > 0;
	if (totalLinks === 0) {
		listEl.createDiv({
			cls: 'ioto-pt-empty',
			text: t('periodTrace.empty.task'),
		});
		return {
			searchVisible: true,
			matched: 0,
			total: 0,
			clearVisible: queryActive,
		};
	}

	const taskEl = listEl.createDiv({ cls: 'ioto-pt-task' });
	taskEl.dataset.taskPath = task.path;
	taskEl.dataset.taskInBounds = task.taskInBounds ? 'true' : 'false';
	const contentEl = taskEl.createDiv({ cls: 'ioto-pt-task__content' });

	const tabCounts = countPeriodTraceLinkMatches(
		task,
		(path) => ctx.getBody(path),
		query,
	);
	const selected = resolvePeriodTraceLinkCategory(
		task.links,
		ctx.getSelectedLinkCategory(),
	);
	const tabsEl = contentEl.createDiv({
		cls: 'ioto-pt-tabs',
		attr: { role: 'tablist' },
	});
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const rawCount = task.links[category].length;
		const displayCount = tabCounts.counts[category];
		const isSelected = category === selected;
		const tabEl = tabsEl.createEl('button', {
			cls: `ioto-pt-tab ioto-pt-tab--${category}${isSelected ? ' is-active' : ''}${rawCount === 0 ? ' is-empty' : ''}`,
			attr: {
				type: 'button',
				role: 'tab',
				'data-pt-action': 'select-category',
				'data-category': category,
				'aria-selected': isSelected ? 'true' : 'false',
				'aria-label': `${t(CATEGORY_LABEL_KEYS[category])} ${displayCount}`,
			},
		});
		if (rawCount === 0) tabEl.disabled = true;
		tabEl.createSpan({
			cls: 'ioto-pt-tab__label',
			text: t(CATEGORY_LABEL_KEYS[category]),
		});
		tabEl.createSpan({
			cls: 'ioto-pt-tab__count',
			text: String(displayCount),
		});
	}

	const panelEl = contentEl.createDiv({
		cls: 'ioto-pt-tab-panel',
		attr: { 'data-category': selected },
	});
	const filteredLinks = queryActive
		? filterPeriodTraceLinks(
			task.links[selected],
			(path) => ctx.getBody(path),
			query,
		)
		: {
			items: [...task.links[selected]],
			matched: task.links[selected].length,
			total: task.links[selected].length,
		};
	const { inBounds, outOfBounds } = splitPeriodTraceLinks(filteredLinks.items);
	const pendingSelected =
		tabCounts.pendingBody[selected] || ctx.isBodyIndexing();
	if (inBounds.length > 0) {
		renderLinkList(panelEl, inBounds, nowMs, tokens, ctx);
	} else if (!queryActive) {
		panelEl.createDiv({
			cls: 'ioto-pt-link-empty',
			text: t('periodTrace.link.noneInPeriod'),
		});
	} else if (pendingSelected) {
		panelEl.createDiv({
			cls: 'ioto-pt-search-status',
			text: t('periodTrace.search.indexing'),
		});
	} else if (outOfBounds.length > 0) {
		panelEl.createDiv({
			cls: 'ioto-pt-link-empty',
			text: t('periodTrace.search.emptyInPeriod'),
		});
	} else {
		renderSearchEmpty(
			panelEl,
			t('periodTrace.search.emptyLinks', [query.trim()]),
		);
	}

	if (outOfBounds.length > 0) {
		const oobEl = panelEl.createDiv({ cls: 'ioto-pt-oob' });
		const expanded = ctx.isOutOfBoundsExpanded(task.path, selected);
		const moreEl = oobEl.createEl('button', {
			cls: 'ioto-pt-oob__toggle',
			attr: {
				type: 'button',
				'data-pt-action': 'toggle-more',
				'data-task': task.path,
				'data-category': selected,
			},
		});
		moreEl.setAttribute('aria-expanded', expanded ? 'true' : 'false');
		moreEl.createSpan({
			cls: 'ioto-pt-oob__toggle-label',
			text: expanded
				? t('periodTrace.link.hideOutOfBounds')
				: t('periodTrace.link.moreOutOfBounds', [String(outOfBounds.length)]),
		});
		const iconEl = moreEl.createSpan({
			cls: 'ioto-pt-oob__toggle-icon',
			attr: { 'aria-hidden': 'true' },
		});
		setIcon(iconEl, expanded ? 'chevron-up' : 'chevron-down');
		if (expanded) renderLinkList(oobEl, outOfBounds, nowMs, tokens, ctx, true);
	}

	if (queryActive && inBounds.length > 0 && pendingSelected) {
		panelEl.createDiv({
			cls: 'ioto-pt-search-status',
			text: t('periodTrace.search.indexing'),
		});
	}

	return {
		searchVisible: true,
		matched: filteredLinks.items.length,
		total: task.links[selected].length,
		clearVisible: queryActive,
	};
}

const NO_SEARCH_SUMMARY: PeriodTraceRenderSummary = {
	searchVisible: false,
	matched: 0,
	total: 0,
	clearVisible: false,
};

export function renderPeriodTraceBreadcrumb(
	breadcrumbEl: HTMLElement,
	snapshot: PeriodTraceSnapshot | null,
	ctx: PeriodTraceViewContext,
): void {
	breadcrumbEl.empty();
	if (!snapshot || snapshot.projects.length === 0) return;
	renderBreadcrumb(breadcrumbEl, ctx.getDrill(), snapshot);
}

export function renderPeriodTraceCards(
	listEl: HTMLElement,
	snapshot: PeriodTraceSnapshot | null,
	ctx: PeriodTraceViewContext,
): PeriodTraceRenderSummary {
	listEl.empty();
	if (!snapshot || snapshot.projects.length === 0) {
		listEl.createDiv({ cls: 'ioto-pt-empty', text: t('periodTrace.empty') });
		return { ...NO_SEARCH_SUMMARY };
	}
	const drill = ctx.getDrill();
	const nowMs = Date.now();
	if (drill.level === 'projects') {
		renderProjectWall(listEl, snapshot, nowMs);
		return { ...NO_SEARCH_SUMMARY };
	}
	const project = findProject(snapshot, drill.project);
	if (!project) {
		renderProjectWall(listEl, snapshot, nowMs);
		return { ...NO_SEARCH_SUMMARY };
	}
	if (drill.level === 'project') {
		return renderTaskCards(listEl, project, ctx, nowMs);
	}
	const task = findTask(project, drill.task);
	if (!task) {
		return renderTaskCards(listEl, project, ctx, nowMs);
	}
	return renderTaskLinks(listEl, task, ctx, nowMs);
}
