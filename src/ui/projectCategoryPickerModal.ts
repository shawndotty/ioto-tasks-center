/**
 * 任务中心「编辑项目分类」的选择器（[[Plan-20261205-121037]] S2）。
 *
 * 照抄 QuadrantProjectPickerModal 的 pick()/onClose 安全 resolve 范式：
 * 核心 selectSuggestion 是「先 close() 再 onChooseItem()」，onClose 里同步
 * resolve(null) 会吞掉选择结果，故延到微任务。
 * Modal 自身不写盘，持久化统一交给 changeProjectCategory。
 */

import { FuzzySuggestModal } from 'obsidian';
import type { App } from 'obsidian';

import { t } from '../lang/helpter';
import type {
	CategoryPick,
	CategoryPickerOption,
} from '../tasks-center/project-category-edit';
import { TaskNameModal } from './taskNameModal';

export class ProjectCategoryPickerModal extends FuzzySuggestModal<CategoryPickerOption> {
	private readonly options: readonly CategoryPickerOption[];
	private resolvePromise: ((value: CategoryPick | null) => void) | null = null;
	private isResolved = false;
	/** 选了「新增分类…」：结果要等 TaskNameModal 异步取名，先挡掉 onClose 的 null。 */
	private isPickingNewName = false;

	constructor(app: App, options: readonly CategoryPickerOption[]) {
		super(app);
		this.options = options;
		this.setTitle(t('modal.editProjectCategory.title'));
		this.setPlaceholder(t('modal.editProjectCategory.placeholder'));
	}

	pick(): Promise<CategoryPick | null> {
		return new Promise((resolve) => {
			this.resolvePromise = resolve;
			this.open();
		});
	}

	getItems(): CategoryPickerOption[] {
		return [...this.options];
	}

	getItemText(option: CategoryPickerOption): string {
		if (option.kind === 'empty') {
			return t('projectCenter.category.empty');
		}
		if (option.kind === 'new') {
			return t('projectCenter.category.addNew');
		}
		return option.name;
	}

	onChooseItem(option: CategoryPickerOption): void {
		if (option.kind === 'new') {
			this.isPickingNewName = true;
			this.close();
			void this.promptNewName();
			return;
		}
		this.resolve(
			option.kind === 'empty'
				? { kind: 'empty' }
				: { kind: 'existing', name: option.name },
		);
		this.close();
	}

	onClose(): void {
		queueMicrotask(() => {
			// 新增分类分支的结果由 promptNewName 异步给出，这里不能抢先 resolve(null)。
			if (this.isPickingNewName) {
				return;
			}
			this.resolve(null);
		});
	}

	private async promptNewName(): Promise<void> {
		const raw = await new TaskNameModal(
			this.app,
			t('projectCenter.category.addTitle'),
			t('projectCenter.category.addPlaceholder'),
			{
				descriptionText: t('projectCenter.category.addDesc'),
				confirmButtonText: t('modal.create'),
			},
		).openAndGetValue();
		const name = raw?.trim() ?? '';
		this.resolve(name ? { kind: 'new', name } : null);
	}

	private resolve(value: CategoryPick | null): void {
		if (this.isResolved) {
			return;
		}
		this.isResolved = true;
		this.resolvePromise?.(value);
	}
}
