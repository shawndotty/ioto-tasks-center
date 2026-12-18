import type { App } from 'obsidian';
import { Notice } from 'obsidian';

import { t } from '../../lang/helpter';
import type { TaskViewHost } from './task-view-host';
import { collectCardLines } from './card-navigation';
import { resolvePolishCapability } from './task-polish-capability';
import {
	EDIT_ITEM_CONTROLS_COMMAND_ID,
	INSERT_OUTGOING_LINK_COMMAND_ID,
	COMMAND_READINESS_POLL_MS,
	COMMAND_READINESS_TIMEOUT_MS,
	type CommandRegistryLike,
} from './task-view-constants';

/**
 * 目标命令当前是否可派发：`app.commands` 已注册该 id 且具备 `executeCommandById`。
 * 照 `runTask()` 的判据抽成方法，供编辑控制器按可用性隐藏按钮
 * （[[Plan-20261005-111411]] §三 步骤 4）。
 */
export function canDispatch(
	host: { app: App },
	commandId: string,
): boolean {
	const registry = (host.app as App & { commands?: CommandRegistryLike })
		.commands;
	return Boolean(
		registry?.commands &&
			commandId in registry.commands &&
			registry.executeCommandById,
	);
}

/**
 * 派发 ioto-settings 命令（照 `runTask()` 口径）。正常情况下按钮已按可用性
 * 隐藏，走到这里说明存在竞态（命令刚被注销），给 `Notice` 兜底不静默。
 */
export function dispatchCommand(view: TaskViewHost, commandId: string): void {
	const registry = (view.app as App & { commands?: CommandRegistryLike })
		.commands;
	if (!canDispatch(view, commandId)) {
		new Notice(t('notice.iotoTaskView.runTaskUnavailable'));
		return;
	}
	void Promise.resolve(registry?.executeCommandById?.(commandId));
}

/**
 * 卡片动作区基础 ioto-settings 命令是否均已注册（补偿判据）。
 * 仅以插入出链 / 编辑条目控制这两条基础命令为全有门禁；新按钮（如插入项目笔记）
 * 由 `buildEditingController` 按各自命令的 `canDispatch` 独立判定——不把新命令
 * 绑进全有门禁，否则旧版 ioto-settings 缺新命令会让轮询空转到 5s 超时
 * （[[Plan-20261218-194002]] 步骤 5）。
 */
export function areCardActionCommandsReady(view: TaskViewHost): boolean {
	return (
		canDispatch(view, INSERT_OUTGOING_LINK_COMMAND_ID) &&
		canDispatch(view, EDIT_ITEM_CONTROLS_COMMAND_ID)
	);
}

/** 润色能力是否就绪：ioto-settings 已加载且暴露 `aiService.generatePlainText`。 */
export function isPolishCapabilityReady(view: TaskViewHost): boolean {
	return resolvePolishCapability(view.app) !== null;
}

/** 取消在途的命令就绪补偿轮询（幂等；命令已齐 / 视图卸载时收口）。 */
export function clearCommandReadinessTimer(view: TaskViewHost): void {
	if (view.commandReadinessTimer !== null) {
		window.clearTimeout(view.commandReadinessTimer);
		view.commandReadinessTimer = null;
	}
}

/**
 * 命令就绪补偿：渲染后若目标命令缺位，挂一趟轻量短轮询，命令一旦出现即对
 * **全部卡就地重建动作区**并自停；超时则保持隐藏。
 *
 * 基础按钮（出链 / 条目控制）是「渲染那一刻」按 `app.commands.commands` 里
 * 命令是否已注册来**有条件创建**的，而 ioto-settings 延迟 1s 才注册命令 →
 * 视图落在窗口内渲染就会漏建。这里把「一次性判定」改成「等到就绪或超时」。
 * 同批注册的其它按钮（如插入项目笔记）按自身 `canDispatch` 独立判定，随触发的
 * `refreshCardActions` 一并出现，无需额外轮询分支。
 *
 * 幂等：命令已齐或已有在途轮询时直接返回，连续重绘共用一趟，避免叠加轮询。
 * 补建走 `refreshCardActions`（只重建动作区），**不整树重绘**、不打断内联编辑。
 */
export function awaitCommandReadiness(view: TaskViewHost): void {
	if (areCardActionCommandsReady(view) && isPolishCapabilityReady(view)) {
		clearCommandReadinessTimer(view);
		return;
	}
	if (view.commandReadinessTimer !== null) {
		return;
	}
	const deadline = Date.now() + COMMAND_READINESS_TIMEOUT_MS;
	const tick = (): void => {
		view.commandReadinessTimer = null;
		if (areCardActionCommandsReady(view) && isPolishCapabilityReady(view)) {
			for (const line of collectCardLines(view.contentEl)) {
				view.refreshCardActions(line);
			}
			return;
		}
		if (Date.now() < deadline) {
			view.commandReadinessTimer = window.setTimeout(
				tick,
				COMMAND_READINESS_POLL_MS,
			);
		}
	};
	view.commandReadinessTimer = window.setTimeout(
		tick,
		COMMAND_READINESS_POLL_MS,
	);
}
