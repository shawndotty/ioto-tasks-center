/**
 * 任务中心「编辑项目分类」的纯函数与写盘编排（[[Plan-20261205-121037]] S1）。
 *
 * 复用项目中心同一份数据（_project.md 的 IOTOProject.category）与同一套写函数，
 * 不另起字段、不加设置开关。菜单只负责拿项目，写盘统一走 changeProjectCategory。
 */

import { Notice } from 'obsidian';
import type { App } from 'obsidian';

import { t } from '../lang/helpter';
import { collectCategoryOptions } from '../views/project-center-types';
import {
	ensureProjectMetadataFile,
	updateProjectMetadata,
} from './project-metadata';

/** Fuzzy 选择器的一项：未分类 / 既有分类 / 新增分类哨兵。 */
export type CategoryPickerOption =
	| { kind: 'empty' }
	| { kind: 'existing'; name: string }
	| { kind: 'new' };

/** 用户最终选定（新增分类时 name 已解出）。 */
export type CategoryPick =
	| { kind: 'empty' }
	| { kind: 'existing'; name: string }
	| { kind: 'new'; name: string };

export interface CategoryChangePlan {
	category: string | null;
	newOption: string | null;
}

export function normalizeCategoryInput(
	raw: string | null | undefined,
): string | null {
	const trimmed = raw?.trim() ?? '';
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * 候选 = 未分类 + (设置列表 ∪ 项目实际分类) + 新增分类…。
 * 用 collectCategoryOptions 而非 collectVisibleCategoryOptions，
 * 才能选到「设置里有、暂时没人用」的幽灵分类。
 */
export function buildCategoryPickerOptions(
	configured: string[],
	assigned: Array<string | undefined>,
): CategoryPickerOption[] {
	return [
		{ kind: 'empty' },
		...collectCategoryOptions(configured, assigned).map(
			(name): CategoryPickerOption => ({ kind: 'existing', name }),
		),
		{ kind: 'new' },
	];
}

export function planCategoryChange(
	pick: CategoryPick | null,
): CategoryChangePlan | null {
	if (!pick) {
		return null;
	}
	if (pick.kind === 'empty') {
		return { category: null, newOption: null };
	}
	const category = normalizeCategoryInput(pick.name);
	if (!category) {
		return null;
	}
	return {
		category,
		newOption: pick.kind === 'new' ? category : null,
	};
}

/**
 * 写盘唯一入口。新增分类先写设置列表、后写 metadata（与项目中心一致），
 * 避免下拉里出现「项目用了但设置里没有」的幽灵分类。
 * 成功/失败 Notice 都在这里给，View 不重复给。
 */
export async function changeProjectCategory(
	app: App,
	tasksRootPath: string,
	projectName: string,
	plan: CategoryChangePlan,
	addCategoryOption: (category: string) => Promise<void>,
): Promise<boolean> {
	try {
		if (plan.newOption) {
			await addCategoryOption(plan.newOption);
		}
		const file = await ensureProjectMetadataFile(
			app,
			tasksRootPath,
			projectName,
		);
		await updateProjectMetadata(app, file, { category: plan.category });
		new Notice(t('projectCenter.notice.categoryUpdated'));
		return true;
	} catch (error) {
		const message =
			error instanceof Error
				? error.message
				: t('projectCenter.notice.updateMetadataFailed');
		new Notice(message);
		return false;
	}
}
