import type { App } from 'obsidian';

import { compileCustomTaskFilter } from '../views/task-custom-filter';
import type { CustomTaskFilterTabConfig } from '../settings-types';
import type { TaskFileEntry } from '../tasks-center/types';
import type { IOTOTasksCenterView } from '../views/iotoTasksCenterView';
import { TaskCustomFilterModal } from './taskCustomFilterModal';

// 字符串字面量避免 settings → view → settings 的值级循环依赖。
const TASKS_CENTER_VIEW_TYPE = 'IOTOTasksCenter';

export interface OpenCustomTaskFilterModalOptions {
	initialConfig?: CustomTaskFilterTabConfig;
	projectOptions: string[];
	getCurrent: () => CustomTaskFilterTabConfig[];
	save: (next: CustomTaskFilterTabConfig[]) => Promise<void>;
	onSaved?: () => void;
}

function getPreviewView(app: App): IOTOTasksCenterView | undefined {
	const leaves = app.workspace.getLeavesOfType(TASKS_CENTER_VIEW_TYPE);
	if (leaves.length === 0) {
		return undefined;
	}
	const recentLeaf = app.workspace.getMostRecentLeaf();
	const activeLeaf =
		recentLeaf && leaves.includes(recentLeaf) ? recentLeaf : null;
	const orderedLeaves =
		activeLeaf && leaves.includes(activeLeaf)
			? [activeLeaf, ...leaves.filter((leaf) => leaf !== activeLeaf)]
			: leaves;
	const firstView = orderedLeaves[0]?.view;
	return firstView as IOTOTasksCenterView | undefined;
}

function collectPropertyKeySuggestions(app: App): string[] {
	const keys = new Set<string>(['Project', 'Plan', 'tags']);
	for (const leaf of app.workspace.getLeavesOfType(TASKS_CENTER_VIEW_TYPE)) {
		const view = leaf.view as IOTOTasksCenterView | undefined;
		if (!view || !Array.isArray(view.tasks)) {
			continue;
		}
		for (const task of view.tasks) {
			for (const key of Object.keys(task.propertyValues ?? {})) {
				keys.add(key);
			}
			for (const key of Object.keys(view.getCustomTaskFilterProps(task))) {
				if (key !== 'position') {
					keys.add(key);
				}
			}
		}
	}
	return Array.from(keys).sort((left, right) => left.localeCompare(right));
}

export function openCustomTaskFilterModal(
	app: App,
	options: OpenCustomTaskFilterModalOptions,
): void {
	new TaskCustomFilterModal(app, {
		initialConfig: options.initialConfig,
		propertyKeySuggestions: collectPropertyKeySuggestions(app),
		projectOptions: options.projectOptions,
		currentProjectName: getPreviewView(app)?.selectedProject ?? null,
		getPreview: (draft) => {
			const view = getPreviewView(app);
			if (!view) {
				return null;
			}
			const matcher = compileCustomTaskFilter(draft);
			const count = view.tasks.filter((task: TaskFileEntry) =>
				matcher(task, view.getCustomTaskFilterProps(task)),
			).length;
			return {
				count,
				total: view.tasks.length,
				projectLabel: view.selectedProject ?? '',
			};
		},
		onSave: async (config) => {
			const current = options.getCurrent();
			const next = options.initialConfig
				? current.map((item) =>
						item.id === config.id ? config : item,
					)
				: [...current, config];
			await options.save(next);
			options.onSaved?.();
		},
	}).open();
}
