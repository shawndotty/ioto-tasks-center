/**
 * 卡片动作区「命令族」桥接（[[Plan-20261003-105625]]、[[Plan-20261005-233822]]、
 * [[Discuss-20261006-150839]]）。
 *
 * 目标：在 IOTOTask 视图**卡片内联编辑态**下，让卡片动作区派发的两条 `ioto-settings`
 * 命令可用，并复用其原生弹窗，不改动 `ioto-settings`：
 *   - 「条目控制」（`ioto-settings:ioto-edit-item-controls`）：需要假视图 + 桥接编辑器；
 *   - 「插入出链」（`ioto-settings:ioto-insert-outgoing-link`）：命令本身就能跑通，
 *     桥接只负责**派发后的弹窗锚定**（与条目控制同源几何，见 `fit-anchored-popup.ts`）；
 *   - 「插入项目笔记」（`ioto-settings:ioto-insert-project-note`）：与出链完全同构
 *     （同样读 `getActiveFile()` + `activeEditor?.editor`），只需弹窗锚定；差异仅在
 *     缺 `Project` 时的两段式弹窗（见 `fitTaskProjectNotePopoverWhenMounted`）。
 *
 * 另有一类「同族命令」不弹窗，只需**派发前落盘**：
 *   - 「执行任务」命令族（`ioto-run-task` / `-dry-run` / `-checklist`）：其对端
 *     `saveActiveNote` 只认 `MarkdownView`，IOTOTask（`TextFileView`）会被 early
 *     return → 编辑态里刚输入、尚未节流落盘的内容不会进 Agent 的 `vault.read`
 *     （[[Discuss-20261006-150839]] §一）。故拦截层先 `autosaveEdit()` 把标题
 *     + 续写的最新正文非破坏性落盘（不退出编辑态），**再**派发命令
 *     （[[Plan-20261215-101442]]）；`run-task` 只要求 `vault.read` 读到最新正文，
 *     `autosaveEdit` 已满足且不破坏编辑态。
 *
 * 条目控制为什么需要桥接（Research §二）：该命令入口即
 * `getActiveViewOfType(MarkdownView)`，IOTOTask 是 `TextFileView` 的子类、不是
 * `MarkdownView` → 返回 `null` → 静默返回；即便绕过第一层，卡片编辑器里装的是
 * 「展示正文」（无 `- [ ]`、无 `#ioto/*`），仍会被整行判据挡下
 * （弹「请先把光标放到任务行上」）。
 *
 * 三层桥接（仅条目控制路径）：
 *   ① 入口：包装 `app.commands.executeCommand`（热键与命令面板的公共下游），只命中
 *      命令族成员，且仅当「活动视图是 IOTOTask 且正在内联编辑」时启用；其余命令 /
 *      其余视图原样透传；
 *   ② 假视图：临时把 `app.workspace.getActiveViewOfType` 对 `MarkdownView` 的查询
 *      换成 `{ editor: 桥接编辑器, file: 视图自己的 TFile }`，其它类型透传真实实现；
 *   ③ 桥接编辑器：用**文件真实整行**实现命令用到的 Editor 面
 *      （getCursor / getLine / transaction / charCoords / getScrollInfo）。
 *
 * 还原时机：`openForActiveLine` 只在**首个同步段**查询一次视图（此后把返回值存在
 * 局部变量里跨 await 使用），因此命令同步派发返回后用微任务 + 宏任务尽快还原 shim，
 * 把影响窗压到「命令派发后的一瞬」，而非整个面板生命周期。出链路径不装 shim。
 *
 * 本文件运行期只依赖 `obsidian` 的 `MarkdownView`；宿主类型从视图侧 **type-only**
 * 引入，避免与 `iotoTaskView.ts` 形成运行期循环依赖，也便于 jiti 直接单测。
 */

import { MarkdownView } from 'obsidian';
import type { App } from 'obsidian';

import type { ItemControlBridgeHost } from '../iotoTaskView';
import {
	fitItemControlPanelWhenMounted,
	fitTaskOutlinkPopoverWhenMounted,
	fitTaskProjectNotePopoverWhenMounted,
} from './fit-anchored-popup';
import {
	isCardEditing,
	type EditingKind,
} from './task-view-editing-state';

/**
 * IOTOTask 的视图类型标识。
 * 定义在此以便桥接层零依赖视图实现；由 `iotoTaskView.ts` 再导出，外部导入路径不变。
 */
export const IOTO_TASK_VIEW_TYPE = 'IOTOTask';

/** `ioto-settings` 的「编辑条目控制」命令 id（其 `ensureCommandHotkey` 固定为 Alt+I）。 */
export const ITEM_CONTROL_COMMAND_ID = 'ioto-settings:ioto-edit-item-controls';

/** 卡片动作区「插入出链」命令 id（与 `iotoTaskView.ts:131` 同值）。 */
export const TASK_OUTLINK_COMMAND_ID = 'ioto-settings:ioto-insert-outgoing-link';

/** 卡片动作区「插入项目笔记」命令 id（[[Plan-20261218-194002]] 步骤 2；ioto-settings v2.9.3 已含）。 */
export const TASK_PROJECT_NOTE_COMMAND_ID =
	'ioto-settings:ioto-insert-project-note';

/**
 * 「执行任务」命令族（`ioto-settings: commands-service.ts:180/187/194`）。
 * 三个命令语义一致（正则 / 干跑 / 清单），共享同一份「执行前落盘」需求，
 * 故一起纳入桥接（[[Discuss-20261006-150839]] §四 Q2 默认）。
 */
export const RUN_TASK_COMMAND_ID = 'ioto-settings:ioto-run-task';
export const RUN_TASK_DRY_RUN_COMMAND_ID = 'ioto-settings:ioto-run-task-dry-run';
export const RUN_TASK_CHECKLIST_COMMAND_ID =
	'ioto-settings:ioto-run-task-checklist';

/**
 * Templater 模板热键命令前缀（`Insert <template>` → `templater-obsidian:<模板路径>`）。
 * 这些命令会中途打开/切换笔记、事后再写回活动编辑器，需要写回窗口
 * （[[Research-20261008-105532]] §一、§五 A）。
 */
export const TEMPLATER_COMMAND_PREFIX = 'templater-obsidian:';

/**
 * 桥接命令族：三个弹窗共用「派发后锚定」，执行任务族共用「派发前落盘」，
 * external-writeback 族（Templater 模板命令）共用「命令运行期挂起 blur 销毁」。
 */
export type BridgedCommandKind =
	| 'item-control'
	| 'task-outlink'
	| 'task-project-note'
	| 'run-task'
	| 'external-writeback';

/** 纯判据：命令 id → 桥接类别；非桥接命令返回 null。 */
export function resolveBridgedCommand(id: unknown): BridgedCommandKind | null {
	if (id === ITEM_CONTROL_COMMAND_ID) {
		return 'item-control';
	}
	if (id === TASK_OUTLINK_COMMAND_ID) {
		return 'task-outlink';
	}
	if (id === TASK_PROJECT_NOTE_COMMAND_ID) {
		return 'task-project-note';
	}
	if (
		id === RUN_TASK_COMMAND_ID ||
		id === RUN_TASK_DRY_RUN_COMMAND_ID ||
		id === RUN_TASK_CHECKLIST_COMMAND_ID
	) {
		return 'run-task';
	}
	if (typeof id === 'string' && id.startsWith(TEMPLATER_COMMAND_PREFIX)) {
		return 'external-writeback';
	}
	return null;
}

/**
 * 纯判据：只在 IOTOTask 视图**卡片级内联编辑态**启用桥接。
 *
 * 两类命令都依赖编辑态存活：条目控制走 `getItemControlHost`（要求 editingLine /
 * editingHandle），出链读 `activeEditor?.editor`（编辑器已由 `embedded-editor` 登记）。
 * 续行 / Section 编辑态与只读态一样：命令原样透传，核心默认行为不变。
 */
export function shouldBridgeInTaskView(
	viewType: unknown,
	kind: EditingKind,
): boolean {
	return viewType === IOTO_TASK_VIEW_TYPE && isCardEditing(kind);
}

/** 命令写回时传给桥接编辑器的 changes 形状（只取首个 change 的 text）。 */
export interface BridgeEditorChanges {
	changes?: Array<{ text?: string }>;
}

/** 命令实际用到的 Editor 面（最小适配面，随对方版本增补）。 */
export interface BridgeEditor {
	getCursor(): { line: number; ch: number };
	getLine(line: number): string;
	transaction(changes: BridgeEditorChanges): void;
	charCoords(): { top: number; left: number; bottom: number; right: number };
	getScrollInfo(): {
		clientWidth: number;
		width: number;
		clientHeight: number;
		top: number;
		left: number;
	};
}

/**
 * 桥接编辑器：全部委托给宿主的**文件级**数据，不接触卡片 DOM 文本。
 *
 * - `getLine(editingLine)` 返回「磁盘行 + 未提交 CM 正文」的**合成整行**
 *   （`replaceTaskBody`），保住用户输入且让控制标签写回正确；
 * - `transaction` 取 `changes[0].text`（面板已给出完整整行）→ 宿主走
 *   `commitTaskLineAction` 原子写回。
 */
export function createBridgeEditor(host: ItemControlBridgeHost): BridgeEditor {
	return {
		getCursor: () => ({ line: host.line, ch: 0 }),
		getLine: (line: number) =>
			line === host.line ? host.readBridgeLine() : host.readDiskLine(line),
		transaction: (changes: BridgeEditorChanges) => {
			const text = changes?.changes?.[0]?.text;
			if (typeof text === 'string') {
				void host.commitBridgeLine(text);
			}
		},
		charCoords: () => host.getLineCoords(host.line),
		getScrollInfo: () => {
			// ioto-settings 的 positionPanel 读 `.clientWidth`（缺省回退 560）；
			// 同时给出 width，兼容不同版本的读法。
			const width = host.getScrollWidth();
			return {
				clientWidth: width,
				width,
				clientHeight: 0,
				top: 0,
				left: 0,
			};
		},
	};
}

interface WorkspaceLike {
	getActiveViewOfType: (type: unknown) => unknown;
}

/**
 * 临时改写 `getActiveViewOfType`：对 `MarkdownView` 返回假视图，其它类型透传真实实现。
 * 返回**幂等**的还原函数。
 */
export function shimActiveMarkdownView(
	app: App,
	host: ItemControlBridgeHost,
): () => void {
	const workspace = app.workspace as unknown as WorkspaceLike;
	const original = workspace.getActiveViewOfType.bind(workspace);
	let restored = false;

	workspace.getActiveViewOfType = (type: unknown): unknown => {
		if (type === MarkdownView) {
			return { editor: createBridgeEditor(host), file: host.file };
		}
		return original(type);
	};

	return () => {
		if (restored) {
			return;
		}
		restored = true;
		workspace.getActiveViewOfType = original;
	};
}

/** 活动视图里可由桥接识别的成员（鸭子类型，不 import 视图类）。 */
interface ItemControlHostView {
	getViewType?: () => string;
	getItemControlHost?: () => ItemControlBridgeHost | null;
	/** 编辑态种类真源（派生，只读）；缺省按「非卡片编辑」处理。 */
	editingKind?: EditingKind;
}

function resolveBridgeHost(app: App): ItemControlBridgeHost | null {
	try {
		// 需要「任意类型的活动视图」，只有 activeLeaf 能拿到；
		// `getActiveViewOfType` 必须传入视图类，而本层刻意不 import 视图实现。
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		const view = app.workspace.activeLeaf?.view as unknown as
			| ItemControlHostView
			| undefined;
		const host = view?.getItemControlHost?.() ?? null;
		if (!host) {
			return null;
		}
	return shouldBridgeInTaskView(view?.getViewType?.(), view?.editingKind ?? null)
		? host
		: null;
	} catch {
		return null;
	}
}

/** 提供「非破坏性落盘」原语的活动视图（鸭子类型，不 import 视图类）。 */
interface SaveableView {
	getViewType?: () => string;
	autosaveEdit?: () => Promise<void>;
}

/**
 * 解析活动 IOTOTask 视图的**非破坏性落盘原语**（`iotoTaskView.autosaveEdit`）。
 *
 * 与 `resolveBridgeHost` 的区别：后者绑定「标题编辑器存活」（`editingLine` /
 * `editingHandle`），只覆盖标题编辑器；本函数对**任一编辑态**都返回，
 * 因为 `autosaveEdit` 是视图级的、只写盘不退出编辑态。
 * 非 IOTOTask 视图 / 缺原语 → `null`（命令原样透传，交回 ioto-settings 自己处理）。
 */
function resolveSaveableView(app: App): (() => Promise<void>) | null {
	try {
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		const view = app.workspace.activeLeaf?.view as unknown as
			| SaveableView
			| undefined;
		if (view?.getViewType?.() !== IOTO_TASK_VIEW_TYPE) {
			return null;
		}
		const save = view.autosaveEdit;
		if (typeof save !== 'function') {
			return null;
		}
		return () => Promise.resolve(save.call(view));
	} catch {
		return null;
	}
}

/** 提供「外部写回窗口」原语的活动视图（鸭子类型，不 import 视图类）。 */
interface ExternalWritebackView {
	getViewType?: () => string;
	beginExternalEditorWriteback?: () => boolean;
	endExternalEditorWriteback?: () => void;
}

/**
 * 解析活动 IOTOTask 视图的「外部写回窗口」原语（`begin/endExternalEditorWriteback`）。
 * 非 IOTOTask 视图 / 缺原语 → `null`（命令原样透传）。
 */
function resolveExternalWritebackView(app: App): ExternalWritebackView | null {
	try {
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		const view = app.workspace.activeLeaf?.view as unknown as
			| ExternalWritebackView
			| undefined;
		if (view?.getViewType?.() !== IOTO_TASK_VIEW_TYPE) {
			return null;
		}
		if (
			typeof view.beginExternalEditorWriteback !== 'function' ||
			typeof view.endExternalEditorWriteback !== 'function'
		) {
			return null;
		}
		return view;
	} catch {
		return null;
	}
}

/** `Commands.executeCommand` 的命令形状：判据只取 `id`。 */
interface CommandLike {
	id?: string;
}

interface CommandsLike {
	executeCommand: (command: unknown, evt?: unknown) => unknown;
}

/**
 * 安装命令拦截。返回**卸载函数**：把 `executeCommand` 复原（供 `plugin.register` 使用）。
 *
 * 为什么包 `executeCommand` 而不是 `executeCommandById`（[[Research-20261003-111611]] §二）：
 * 核心热键 `HotkeyManager.onTrigger` 直接 `this.app.commands.executeCommand(cmd)`，
 * **不经过** `executeCommandById`；而 `executeCommandById` 内部就是 `this.executeCommand(n, t)`。
 * 包住 `executeCommand` 可一次覆盖「热键 + 命令面板」两条路径。
 */
export function installItemControlBridge(app: App): () => void {
	// `commands` 未出现在公开的 `App` 类型里，但运行期存在（命令派发入口）。
	const commands = (app as unknown as { commands: CommandsLike }).commands;
	const original = commands.executeCommand.bind(commands);

	commands.executeCommand = (command: unknown, evt?: unknown): unknown => {
		const kind = resolveBridgedCommand((command as CommandLike | undefined)?.id);

		if (kind === 'run-task') {
			// 「执行任务」族：对端 `saveActiveNote` 只认 MarkdownView，IOTOTask 会被
			// early return → 必须先让视图把未落盘的编辑（标题 + 续写）非破坏性写盘
			// （不退出编辑态，[[Plan-20261215-101442]]），再派发，保证 Agent 的
			// `vault.read` 读到完整内容（[[Discuss-20261006-150839]]）。
			// 链式 `then` 保证「落盘完成 → 才执行命令」的顺序，而非并行赌时间。
			const save = resolveSaveableView(app);
			if (!save) {
				return original(command, evt); // 非 IOTOTask / 无原语：原样透传
			}
			return save()
				.catch((error) => {
					// 落盘失败不能连累执行：照 installItemControlBridge 的 catch 口径放行。
					console.error('[IOTO Task] 执行任务前落盘失败，已跳过直接派发', error);
				})
				.then(() => original(command, evt));
		}

		if (kind === 'external-writeback') {
			// 写回窗口（[[Research-20261008-105532]] 方案 A）：命令会中途 openLinkText
			// 抢焦 → 内嵌编辑器将被 blur 销毁 → 事后 replaceSelection 打在死文档上。
			// 窗口期挂起 blur，命令真正跑完后补提交，把回填链接落盘。
			const view = resolveExternalWritebackView(app);
			if (!view || !view.beginExternalEditorWriteback?.()) {
				return original(command, evt); // 非 IOTOTask / 非编辑态：原样透传
			}
			// ⚠️ 核心 `Commands.executeCommand` 只返回 `boolean`，**丢弃 callback 的
			// 返回值（Promise）**（[[Research-20261008-124548]] §二.1）。若拿它的返回值
			// 当释放信号，`Promise.resolve(true)` 在第一个微任务就关窗口——早于模板做任何
			// 事。故临时包装命令对象的回调，捕获其真实返回值（Promise），用它决定窗口
			// 关闭时机（核心的 `a5()` 在同步段内调用回调，包装可即刻还原、无并发窗）。
			const cmd = command as {
				callback?: (...args: unknown[]) => unknown;
				checkCallback?: (...args: unknown[]) => unknown;
			};
			const slot: 'callback' | 'checkCallback' =
				typeof cmd.checkCallback === 'function' ? 'checkCallback' : 'callback';
			const originalCallback = cmd[slot];
			let pending: unknown;
			if (typeof originalCallback === 'function') {
				cmd[slot] = function (this: unknown, ...args: unknown[]): unknown {
					pending = originalCallback.apply(this, args);
					return pending;
				};
			}
			try {
				original(command, evt); // 同步段内触发包装后的回调 → 捕获其 Promise
			} catch (error) {
				cmd[slot] = originalCallback; // 立即还原（无并发窗口）
				// 同步段异常：先释放窗口再上抛，避免编辑态被无限挂起。
				view.endExternalEditorWriteback?.();
				throw error;
			}
			cmd[slot] = originalCallback; // 回调已在同步段被调用，立即还原
			return Promise.resolve(pending).then(
				(value) => {
					view.endExternalEditorWriteback?.();
					return value;
				},
				(error: unknown) => {
					view.endExternalEditorWriteback?.();
					throw error;
				},
			);
		}

		const host = kind ? resolveBridgeHost(app) : null;
		if (!kind || !host) {
			return original(command, evt); // 其余命令 / 其余视图 / 非编辑态：原样透传
		}

		if (kind === 'item-control') {
			// 条目控制走 `getActiveViewOfType(MarkdownView)`，IOTOTask 不是 MarkdownView
			// → 必须装假视图 shim 才能过入口判据。
			const restore = shimActiveMarkdownView(app, host);
			try {
				return original(command, evt);
			} catch (error) {
				// 同步段异常：还原后放行，绝不白屏（异步段异常由 ioto-settings 自己兜底）。
				console.error('[IOTO Task] 条目控制桥接失败，已还原', error);
				restore();
				return undefined;
			} finally {
				// 视图查询发生在命令的同步段；微任务 + 宏任务尽早还原，幂等。
				void Promise.resolve().then(restore);
				window.setTimeout(restore, 0);
				// 面板不在同步段创建（对端先 await buildContext）→ 等它真正挂载后再量高
				// 重定位一次（[[Plan-20261003-172455]]：下方放不下翻上方 / 夹取，不改
				// ioto-settings）。`restore` 只还原视图查询 shim，与定位互不依赖。
				fitItemControlPanelWhenMounted(host);
			}
		}

		// kind === 'task-outlink' | 'task-project-note'：两条命令都读 `getActiveFile()`
		// （TextFileView 满足）与 `activeEditor?.editor`（内联编辑态已由 embedded-editor
		// 登记）→ 今天就能跑通，**无需 shim**；只需在弹窗挂载后做与条目控制同源的锚定。
		// 项目笔记唯一差异：缺 `Project` 时先弹居中输入弹窗、再弹候选建议器 → 由
		// `fitTaskProjectNotePopoverWhenMounted` 做生命周期驱动的等待（永不锚定输入弹窗）。
		try {
			return original(command, evt);
		} finally {
			if (kind === 'task-outlink') {
				fitTaskOutlinkPopoverWhenMounted(host);
			} else {
				fitTaskProjectNotePopoverWhenMounted(host);
			}
		}
	};

	return () => {
		commands.executeCommand = original;
	};
}
