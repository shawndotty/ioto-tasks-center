/**
 * 时段轨迹自定义时间区间：复用四象限的桌面浮层 / 手机 Modal，零改动原 UI 模块。
 */

import { Platform, type App } from 'obsidian';

import {
	DEFAULT_PERIOD_TRACE_FILTER,
	resolvePeriodTraceBounds,
	type PeriodTraceFilter,
} from '../../tasks-center/period-trace-model';
import { toLocalDateString, type TaskTimeField } from '../../tasks-center/task-time-range';
import { QuadrantTimeRangeModal } from '../../ui/quadrantTimeRangeModal';
import { QuadrantTimeRangePopover } from '../quadrant/time-range-popover';

export interface PeriodTraceTimeControlHost {
	readonly app: App;
	readonly contentEl: HTMLElement;
	getFilter(): PeriodTraceFilter;
	setFilter(filter: PeriodTraceFilter): void;
}

export class PeriodTraceTimeControls {
	private popover: QuadrantTimeRangePopover | null = null;

	constructor(private readonly host: PeriodTraceTimeControlHost) {}

	destroy(): void {
		this.popover?.destroy();
		this.popover = null;
	}

	openEditor(anchorEl: HTMLElement): void {
		const nowMs = Date.now();
		const bounds = resolvePeriodTraceBounds(this.host.getFilter(), nowMs);
		const seed = {
			field: bounds.field,
			start:
				bounds.startMs === undefined
					? ''
					: toLocalDateString(bounds.startMs),
			end:
				bounds.endMs === undefined
					? toLocalDateString(nowMs)
					: toLocalDateString(bounds.endMs),
		};
		const onApply = (
			field: TaskTimeField,
			start: string,
			end: string,
		): void => {
			this.host.setFilter({ kind: 'custom', field, start, end });
		};
		const onClear = (): void => {
			this.host.setFilter({ ...DEFAULT_PERIOD_TRACE_FILTER });
		};

		if (Platform.isPhone) {
			new QuadrantTimeRangeModal(this.host.app, {
				...seed,
				onApply,
				onClear,
				onAfterClose: () => anchorEl.focus(),
			}).open();
			return;
		}

		this.popover?.destroy();
		const popover = new QuadrantTimeRangePopover(
			this.host.contentEl.ownerDocument,
		);
		this.popover = popover;
		popover.open({
			hostEl: this.host.contentEl,
			anchorEl,
			...seed,
			onApply,
			onClear,
			onAfterClose: () => {
				if (this.popover === popover) this.popover = null;
			},
		});
	}
}
