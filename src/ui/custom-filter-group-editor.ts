import { ButtonComponent, DropdownComponent, ExtraButtonComponent } from 'obsidian';

import { t } from '../lang/helpter';
import type {
	CustomTaskFilterCondition,
	CustomTaskFilterFilterItem,
} from '../settings-types';
import {
	CUSTOM_FILTER_UI_MAX_DEPTH,
	isCustomFilterGroup,
} from '../views/task-custom-filter-normalize';
import { renderCustomFilterConditionRow } from './custom-filter-condition-row';

export interface CustomFilterGroupEditorContext {
	datalistId: string;
	nextItemId: (kind: 'leaf' | 'group') => string;
	onStructureChanged: () => void;
	onPreviewChanged: () => void;
}

type EditableFilterGroup = { conditions: CustomTaskFilterFilterItem[] };

export function createDefaultCustomFilterLeaf(id: string): CustomTaskFilterCondition {
	return {
		id,
		fieldType: 'title',
		operator: 'contains',
		value: '',
		caseSensitive: false,
	};
}

export function renderCustomFilterAddBar(
	barEl: HTMLElement,
	group: EditableFilterGroup,
	groupDepth: number,
	ctx: CustomFilterGroupEditorContext,
): void {
	barEl.empty();

	new ButtonComponent(barEl)
		.setButtonText(t('modal.taskCustomFilter.addCondition'))
		.onClick(() => {
			group.conditions.push(createDefaultCustomFilterLeaf(ctx.nextItemId('leaf')));
			ctx.onStructureChanged();
		});

	const depthReached = groupDepth >= CUSTOM_FILTER_UI_MAX_DEPTH;
	const addGroupButton = new ButtonComponent(barEl)
		.setButtonText(t('modal.taskCustomFilter.addGroup'))
		.setDisabled(depthReached)
		.onClick(() => {
			if (groupDepth >= CUSTOM_FILTER_UI_MAX_DEPTH) {
				return;
			}
			group.conditions.push({
				id: ctx.nextItemId('group'),
				kind: 'group',
				matchMode: 'all',
				conditions: [createDefaultCustomFilterLeaf(ctx.nextItemId('leaf'))],
			});
			ctx.onStructureChanged();
		});

	if (depthReached) {
		const hint = t('modal.taskCustomFilter.maxGroupDepth');
		addGroupButton.setTooltip(hint);
		addGroupButton.buttonEl.title = hint;
	}
}

export function renderCustomFilterItems(
	container: HTMLElement,
	group: EditableFilterGroup,
	groupDepth: number,
	ctx: CustomFilterGroupEditorContext,
	parentPath = '',
): void {
	container.empty();
	group.conditions.forEach((item, index) => {
		const path = parentPath ? `${parentPath}.${index}` : String(index);
		if (isCustomFilterGroup(item)) {
			const cardEl = container.createDiv({
				cls: 'ioto-tasks-center__custom-filter-group',
			});
			const headerEl = cardEl.createDiv({
				cls: 'ioto-tasks-center__custom-filter-group-header',
			});
			headerEl.createSpan({
				cls: 'ioto-tasks-center__custom-filter-group-label',
				text: t('modal.taskCustomFilter.groupLabel'),
			});
			new DropdownComponent(headerEl)
				.addOption('all', t('modal.taskCustomFilter.matchAll'))
				.addOption('any', t('modal.taskCustomFilter.matchAny'))
				.setValue(item.matchMode)
				.onChange((value) => {
					item.matchMode = value === 'any' ? 'any' : 'all';
					ctx.onPreviewChanged();
				});

			const removeGroupLabel = t('modal.taskCustomFilter.removeGroup');
			const removeGroupButton = new ExtraButtonComponent(headerEl);
			removeGroupButton
				.setIcon('trash-2')
				.setTooltip(removeGroupLabel)
				.setDisabled(group.conditions.length <= 1)
				.onClick(() => {
					if (group.conditions.length <= 1) {
						return;
					}
					group.conditions.splice(index, 1);
					ctx.onStructureChanged();
				});
			removeGroupButton.extraSettingsEl.ariaLabel = removeGroupLabel;

			const bodyEl = cardEl.createDiv({
				cls: 'ioto-tasks-center__custom-filter-group-body',
			});
			renderCustomFilterItems(bodyEl, item, groupDepth + 1, ctx, path);

			const actionsEl = cardEl.createDiv({
				cls: 'ioto-tasks-center__custom-filter-group-actions',
			});
			renderCustomFilterAddBar(actionsEl, item, groupDepth + 1, ctx);
			return;
		}

		renderCustomFilterConditionRow(container, item, {
			datalistId: ctx.datalistId,
			removeDisabled: group.conditions.length <= 1,
			path,
			onPreviewChanged: ctx.onPreviewChanged,
			onRerender: ctx.onStructureChanged,
			onRemove: () => {
				if (group.conditions.length <= 1) {
					return;
				}
				group.conditions.splice(index, 1);
				ctx.onStructureChanged();
			},
		});
	});
}
