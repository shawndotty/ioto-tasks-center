/**
 * 「时段轨迹」渲染上下文（叶子类型模块：只允许 `import type`）。
 */

import type { App } from 'obsidian';

import type {
	PeriodTraceCategory,
	PeriodTraceDrill,
	PeriodTraceFilter,
	PeriodTraceSnapshot,
} from '../../tasks-center/period-trace-model';
import type { TaskTimeField } from '../../tasks-center/task-time-range';

export interface PeriodTraceViewContext {
	readonly app: App;
	getFilter(): PeriodTraceFilter;
	getField(): TaskTimeField;
	getSnapshot(): PeriodTraceSnapshot | null;
	getDrill(): PeriodTraceDrill;
	enterProject(projectName: string): void;
	enterTask(projectName: string, taskPath: string): void;
	goToProjects(): void;
	back(): void;
	isOutOfBoundsExpanded(
		taskPath: string,
		category: PeriodTraceCategory,
	): boolean;
	toggleOutOfBounds(taskPath: string, category: PeriodTraceCategory): void;
	getSelectedLinkCategory(): PeriodTraceCategory | null;
	selectLinkCategory(category: PeriodTraceCategory): void;
	setFilter(filter: PeriodTraceFilter): void;
	setField(field: TaskTimeField): void;
	refresh(): void;
	openTimeRangeEditor(anchorEl: HTMLElement): void;
	openLink(
		path: string,
		kind: 'task' | 'note',
		mods: MouseEvent | null,
	): Promise<void>;
	triggerHoverPreview(
		event: MouseEvent,
		targetEl: HTMLElement,
		path: string,
	): void;
	getSearchQuery(): string;
	setSearchQuery(query: string): void;
	getBody(path: string): string | undefined;
	isBodyIndexing(): boolean;
}
