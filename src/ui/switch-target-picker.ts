/**
 * 通用「切换目标」选择器（[[Plan-20261220-094712]] §三 M2）。
 *
 * 只负责**挑目标**：候选过滤与自指排除由调用方做好，选中后把 `key` 交回调用方
 * （`NoteBrowserModal.switchTo` 重跑一次快照）。范式照 `taskPickerModal.ts`：
 * 用 `FuzzySuggestModal` 借核心的模糊搜索，输入框就是需求里的「搜索框」。
 */

import { FuzzySuggestModal } from 'obsidian';
import type { App } from 'obsidian';

import type { LinkBrowserSwitchTarget } from './note-browser/note-browser-modal';

export interface SwitchTargetPickerModalOptions {
	/** 已过滤好的候选（保持传入顺序，不做二次排序）。 */
	targets: readonly LinkBrowserSwitchTarget[];
	placeholder: string;
	onChoose: (key: string) => void;
	/** 关窗时机（含选中路径）：把焦点还回触发按钮。 */
	onClosed?: () => void;
}

export class SwitchTargetPickerModal extends FuzzySuggestModal<LinkBrowserSwitchTarget> {
	private readonly targets: readonly LinkBrowserSwitchTarget[];
	private readonly onChoose: (key: string) => void;
	private readonly onClosed: (() => void) | undefined;

	constructor(app: App, options: SwitchTargetPickerModalOptions) {
		super(app);
		this.targets = options.targets;
		this.onChoose = options.onChoose;
		this.onClosed = options.onClosed;
		this.setPlaceholder(options.placeholder);
	}

	getItems(): LinkBrowserSwitchTarget[] {
		return [...this.targets];
	}

	getItemText(target: LinkBrowserSwitchTarget): string {
		return target.label;
	}

	onChooseItem(target: LinkBrowserSwitchTarget): void {
		this.onChoose(target.key);
	}

	onClose(): void {
		super.onClose();
		this.onClosed?.();
	}
}
