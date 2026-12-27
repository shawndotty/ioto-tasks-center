/* eslint-disable @typescript-eslint/no-explicit-any,
   @typescript-eslint/no-unsafe-assignment,
   @typescript-eslint/no-unsafe-member-access,
   @typescript-eslint/no-unsafe-call,
   @typescript-eslint/no-unsafe-return,
   @typescript-eslint/no-unnecessary-type-assertion */
/**
 * 内嵌「核心 Markdown 编辑器」（[[Plan-20261003-073911]] §5.4）。
 *
 * 唯一接触 Obsidian 未公开内部 API 的文件：所有 `any`、所有 `try/catch` 都收在这里，
 * 其余模块不碰 `embedRegistry` / `editMode` / `buildLocalExtensions`。
 *
 * 机制照抄 obsidian-kanban：
 *   1. 借 `app.embedRegistry.embedByExtension.md(...)` 造一个临时 Markdown 编辑器，
 *      从 `md.editMode` 上溯两层原型拿到核心编辑器类，立刻 `unload()`；
 *   2. 子类化它以继承全套核心扩展 → 原生 `[[` / `#` 补全、Live Preview、IME；
 *   3. 伪造一个 `MarkdownFileInfo` 风格的 controller 喂给构造函数；
 *   4. 在 `focus` 里把 `app.workspace.activeEditor` 指向 controller（漏掉就没有补全弹窗）。
 *
 * 探测 / 取类失败一律返回 `null`，调用方走「切回 Markdown」降级，绝不报错、绝不白屏。
 */

import { Prec, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { App, Component, TFile } from 'obsidian';

import type { EntryTemplateKeySpec } from '../../tasks-center/task-entry-template-command';

function noop(): void {
	/* intentionally empty */
}

/** 纯判断：注册表里有没有 markdown embed 构造器（注入假对象即可单测）。 */
export function isEmbeddedEditorSupported(registry: unknown): boolean {
	return Boolean((registry as any)?.embedByExtension?.md);
}

export function probeEmbeddedEditorSupport(app: App): boolean {
	try {
		return isEmbeddedEditorSupported((app as any).embedRegistry);
	} catch {
		return false;
	}
}

/**
 * 抢焦点的浮层容器：核心 Modal（含 ioto-settings 的 FuzzySuggestModal）/
 * 核心建议器 / 建议器主体 / 图片灯箱。集中一处，便于随核心版本或 Phase 2
 * 卡片右键菜单增补。
 *
 * `.lightbox`：核心 `showImage()` 构造灯箱时把 `containerEl.tabIndex = -1` 并
 * `focus()`，blur 那一帧 `activeElement` 就是 `.lightbox`；随后核心还会主动
 * `contentDOM.blur()`。放进这里走「落进浮层就放行」分支：不置 blurred、不还原
 * `activeEditor`、不提交 → 编辑器不销毁，灯箱关闭时核心 `view.focus()` 回焦、
 * 我们的 focus 事件重新登记（[[Research-20261031-061126]] §四·R2）。
 * 副作用：`.lightbox` 是全局单例，若「别的视图开着灯箱」时本卡编辑器失焦会被
 * 误判为浮层抢占而跳过提交 —— 概率极低，后果只是「这次没自动退出编辑态」。
 */
export const OVERLAY_FOCUS_SELECTOR =
	'.modal-container, .suggestion-container, .prompt, .lightbox';

/**
 * 「需要主动保焦点」的宿主浮层：由外部插件（ioto-settings）挂进本视图的 quickPanel。
 * 它的按钮是普通 `div`（不可聚焦），点下去会把焦点从内嵌编辑器移走
 * （`document.activeElement` 落到 body），从而触发 blur 提交并把 `activeEditor`
 * 还原为 null —— 依赖 `activeEditor` 的命令（Templater 模板：I/O/T/O）随即报
 * "No active editor"。仅靠 `activeElement` 判据覆盖不到它，故在捕获阶段拦 mousedown。
 *
 * 卡片动作区按钮 `.ioto-task-view__card-action-btn` 同理：它是 `<button>`（可聚焦），
 * 点下去同样会把焦点移出 CM 编辑器 → blur 提交 + 销毁编辑器 + 还原 `activeEditor`；
 * 而出链命令读 `activeEditor?.editor`、条目控制走桥接 `getItemControlHost`，
 * 两者都要求编辑态存活（[[Plan-20261005-111411]] §三 步骤 5，坑 A）。并入本守卫
 * 让 mousedown 不移动焦点、click 照常派发。
 *
 * 「正在编辑的这张卡」自己的勾选框 `.ioto-task-view__card-checkbox` 同理：它是
 * `<button>`（可聚焦），点下去会把焦点移出 CM 编辑器 → blur 提交 → 销毁编辑器，
 * 编辑态先退出、click 才切换状态（[[Report-20261007-092357]] 根因）。并入本守卫
 * 让编辑态内勾选就地完成。**只在 `.is-editing` 限定下命中**：点别的卡的勾选框时
 * 仍走原有 blur 提交语义，跨卡行为零变化。
 *
 * 第四类：编辑态卡片里**附件 embeds 的动作条** `.embed-actions`
 * （[[Research-20261031-061126]] §三、[[Plan-20261031-062122]] 步骤 1）。
 * 该容器由核心 widget 基类 `addAction()` 建立，内含核心「放大」「编辑区块」与
 * Text Popup 注入的 `.text-popup-action` —— **三个图标全在它下面**，所以按容器
 * 拦截即可，不必逐个列类名。其中核心两个是**不可聚焦的 `div`**，点下去同样会让
 * `<body>` 接管焦点 → `.cm-content` 失焦 → blur 提交销毁编辑器 → mouseup 打空、
 * click 根本不派发（表现为「三个图标全点不动」）；Text Popup 那个带
 * `tabindex="0"`，行为一致。**必须带 `.is-editing`**：本守卫挂在 `ownerDoc`
 * 捕获阶段（全应用生效），无条件写 `.embed-actions` 会顺手改掉真 MarkdownView
 * 里的焦点行为。
 *
 * 为什么按宿主拆成三条 `.embed-actions` 规则（[[Research-20261102-051140]] §四·C1）：
 *
 * 1. 同一个 `mountEmbeddedEditor` 有**三个**宿主 —— 卡片（`.ioto-task-view__card`）、
 *    续写容器（`.ioto-task-view__card-continuation`）、节容器（`.ioto-task-view__section`），
 *    `.is-editing` 分别挂在三者各自身上；`closest()` 只能从命中元素向上找，所以
 *    每种宿主都要单列一条，否则该宿主下三个图标全哑。
 * 2. 三条都带 `.is-editing`：守卫挂在 `ownerDoc` 捕获阶段（全应用生效），去掉限定
 *    会顺手改掉真 MarkdownView 的焦点行为。
 * 3. 按 `.embed-actions` 容器拦即覆盖三个图标：核心「放大」「编辑区块」与 Text Popup
 *    的 `.text-popup-action` 都是它的子节点。
 */
export const OVERLAY_FOCUS_GUARD_SELECTOR =
	'.ioto-quick-panel, .ioto-task-view__card-action-btn, .ioto-task-view__card.is-editing .ioto-task-view__card-checkbox, ' +
	'.ioto-task-view__card.is-editing .embed-actions, ' +
	// 续写编辑态：`.is-editing` 挂在 `.card-continuation` 上、卡片只带 `is-selected`，
	// 上一条的卡片限定命中不到 → mousedown 把焦点移出 `.cm-content` → blur 提交销毁
	// 编辑器 → mouseup 打空、click 0 次（[[Research-20261102-051140]] §四·C1）。
	'.ioto-task-view__card-continuation.is-editing .embed-actions, ' +
	// 节正文编辑态同款（`.is-editing` 在 `.ioto-task-view__section` 上），一并覆盖。
	'.ioto-task-view__section.is-editing .embed-actions';

/**
 * 纯判断：给定元素，其是否落在 `selector` 内。
 * 用最小结构接口（只依赖 closest）以便假对象单测，不 import obsidian、不触 DOM。
 */
function elementMatches(
	el: { closest?: (selector: string) => unknown } | null | undefined,
	selector: string,
): boolean {
	if (!el || typeof el.closest !== 'function') {
		return false;
	}
	try {
		return Boolean(el.closest(selector));
	} catch {
		return false;
	}
}

/**
 * 纯判断：给定 `document.activeElement`，是否落在会抢焦点的浮层里。
 */
export function isOverlayFocusTarget(
	el: { closest?: (selector: string) => unknown } | null | undefined,
): boolean {
	return elementMatches(el, OVERLAY_FOCUS_SELECTOR);
}

/**
 * 纯判断：mousedown 目标是否落在「需保焦点的宿主浮层」内；命中则调用方应
 * `preventDefault`，阻止浏览器把焦点移出内嵌编辑器。
 */
export function isOverlayFocusGuardTarget(
	el: { closest?: (selector: string) => unknown } | null | undefined,
): boolean {
	return elementMatches(el, OVERLAY_FOCUS_GUARD_SELECTOR);
}

/**
 * 内嵌编辑器内「链接 span」的焦点守卫选择器（[[Research-20261012-143254]] §4.1）。
 *
 * Live Preview 把链接渲染成 CM6 装饰 span（**不是 `<a>`**）：
 *   <span class="cm-link"><span class="cm-underline" tabindex="-1" draggable="true">PDF</span></span>
 * 该 span 带 draggable/tabindex → 左键 mousedown 不会把光标放进 `.cm-content`，
 * 焦点被甩出编辑器（落到该 span 或 `<body>`）→ CM blur → onBlur → commitXxxEdit
 * （销毁编辑器、退出编辑态）。捕获阶段 preventDefault 掉「移焦 / 起拖」这一默认行为
 * 即可保住编辑态。
 *
 * 只覆盖**渲染态可点击链接装饰**（[[Research-20261227-075024]]）：源码态（光标贴近链接）
 * 的 `.cm-hmd-internal-link` / `.cm-link` / `.cm-url` / `.external-link` 只是 markdown token 类，
 * 没有 `.cm-underline`，也不能拦截其 mousedown——否则会阻断 CodeMirror 6 的原生落光标与
 * 鼠标选区。渲染态 click 仍由核心 `onEditorClick` 正常打开链接；源码态核心因缺少
 * `.cm-underline` 本就不会开链，点击应放行给 CM6。
 * 只管**链接**：标签 span（`.cm-hashtag*`）无 draggable，实测本就没有该问题。
 */
export const EDITOR_LINK_FOCUS_GUARD_SELECTOR =
	'.cm-underline, a.internal-link, a.external-link';

/**
 * 纯判断：mousedown 目标是否落在「编辑器内渲染态可点击链接装饰」上；命中则调用方应
 * `preventDefault`。
 * 与 `isOverlayFocusGuardTarget` 同构，便于用假对象单测选择器契约（不触 DOM）。
 */
export function isEditorLinkFocusGuardTarget(
	el: { closest?: (selector: string) => unknown } | null | undefined,
): boolean {
	return elementMatches(el, EDITOR_LINK_FOCUS_GUARD_SELECTOR);
}

/**
 * 「链接导航窗口」时长：激活编辑器内链接后，浏览器 / Electron 会把焦点移出内嵌编辑器
 * —— 内链 `openLinkText()` 会激活目标笔记所在叶子、外链 `window.open()` 会经 Electron
 * 打开本体文件（元素与窗口一起失焦）。该失焦**不是**「用户点到别处」，不该按失焦提交，
 * 否则 [[Plan-20261012-151027]] 的 mousedown 守卫只挡住了「起拖/移焦」那半程，
 * 链接照常打开、编辑态照样被销毁（[[Research-20261012-152546]] §二）。
 * 在这段窗口内的 blur 视为「导航失焦」放行（宿主只落盘、不销毁），窗口过期后恢复原语义。
 * 取 1000ms：内链核心 `setTimeout(…, 100)` 后才真正换叶，留足余量。
 */
export const EDITOR_LINK_NAVIGATION_GRACE_MS = 1000;

let cachedEditorClass: any = null;
let probeFailed = false;

/** 懒取核心编辑器类，进程内只成功取一次；失败也缓存失败结果，避免每次点卡片都重试。 */
export function getCoreMarkdownEditorClass(app: App): any {
	if (cachedEditorClass) {
		return cachedEditorClass;
	}
	if (probeFailed) {
		return null;
	}

	try {
		const md = (app as any).embedRegistry.embedByExtension.md(
			{ app, containerEl: createDiv(), state: {} },
			null,
			'',
		);
		md.load();
		md.editable = true;
		md.showEditor();
		const MarkdownEditor = Object.getPrototypeOf(
			Object.getPrototypeOf(md.editMode),
		).constructor;
		md.unload();
		cachedEditorClass = MarkdownEditor;
		return cachedEditorClass;
	} catch (error) {
		console.error(
			'[IOTO Task] 无法解析核心 Markdown 编辑器类，内联编辑将降级',
			error,
		);
		probeFailed = true;
		return null;
	}
}

export interface EmbeddedClickableToken {
	type: string;
	from: number;
	to: number;
	[key: string]: unknown;
}

export interface EmbeddedEditorHandle {
	getValue(): string;
	setValue(value: string): void;
	focus(): void;
	/**
	 * 把光标落到 `offset`（clamp 到正文长度）；供模板 `%%Cursor%%` 落点使用。
	 * `scrollIntoView` 默认关（卡片落点另有 `scrollCardIntoView`，两条滚动叠着没收益）。
	 */
	setCursor(offset: number, options?: { scrollIntoView?: boolean }): void;
	/** 当前编辑器 DOM 是否包含给定元素（动作占位符识别聚焦中的内嵌编辑器）。 */
	containsElement(el: Element): boolean;
	/** 在当前选区插入字面文本（覆盖选区，光标落到插入文本末尾，不派发键盘事件）。 */
	insertText(text: string): void;
	/** 发送一个白名单语义按键；返回 false 表示该编辑器不支持或执行失败。 */
	pressKey(spec: EntryTemplateKeySpec): Promise<boolean>;
	/** 光标处的可点击 token（核心 `Editor.getClickableTokenAt`）；不可用时返回 null。 */
	getClickableTokenAtCursor(): EmbeddedClickableToken | null;
	/** 走核心 `triggerClickableToken(token, 'tab')` 打开链接；失败返回 false。 */
	triggerClickableToken(token: EmbeddedClickableToken): boolean;
	/** 当前 CodeMirror EditorView；销毁或不可用时返回 null。 */
	getEditorView(): EditorView | null;
	destroy(): void;
}

/** 内嵌编辑器的宿主回调。不只键盘：还有文档变更（自动落盘用）。 */
export interface EmbeddedEditorHandlers {
	/** Enter：返回 true 表示已接管（提交 / 新建），false 放行给核心。`shiftKey` 供调用方区分语义 */
	onEnter: (cm: EditorView, shiftKey: boolean) => boolean;
	/** 主修饰键 + Enter（Mod+Enter）的接管：返回 true 表示宿主已处理（不落核心）。 */
	onSoftBreak?: (cm: EditorView) => boolean;
	/** 正文为空时的 Backspace：返回 true 表示已接管（删除该行） */
	onDeleteEmpty: (cm: EditorView) => boolean;
	/** Tab / Shift+Tab 缩进：返回 true 表示已接管 */
	onIndent: (delta: number, cm: EditorView) => boolean;
	/** Esc：取消编辑 */
	onEscape: (cm: EditorView) => void;
	/**
	 * 动作占位符语义键：Enter / Shift+Enter / Mod+Enter / Tab / Shift+Tab / Escape
	 * 交给宿主处理器并等待其完成（编辑器重建 / 提交完成后再 resolve）；未提供或返回
	 * false 时 `pressKey` 返回 false。
	 */
	onKeyAction?: (
		spec: EntryTemplateKeySpec,
		cm: EditorView,
	) => Promise<boolean> | boolean;
	/** 失焦：触发提交 */
	onBlur: () => void;
	/** 文档内容变化（不含 IME 组字中间态）：宿主据此排一次自动落盘 */
	onChange: () => void;
	/**
	 * 外部写回窗口（Templater 等命令运行期）：为真时 blur **只挂起**，
	 * 不销毁编辑器 / 不还原 activeEditor / 不提交，使模板跑完后的
	 * `replaceSelection` 落在活文档上（[[Research-20261008-105532]] 方案 A）。
	 */
	shouldDeferBlur?: () => boolean;
	/** 挂起期间记录「发生过 blur」；窗口结束时由宿主决定是否补提交。 */
	onBlurDeferred?: () => void;
	/**
	 * 链接导航失焦：blur 由「激活编辑器内链接」引起（内链换叶 / 外链交系统打开），
	 * 而非用户点到别处。与 `onBlur` 互斥：宿主应**只落盘、保持编辑态**
	 * （同 `endExternalEditorWriteback` 口径），不 destroy、不提交退出
	 * （[[Research-20261012-152546]] §四）。未实现时按普通 blur 处理。
	 */
	onLinkNavigationBlur?: () => void;
}

export interface MountEmbeddedEditorOptions {
	app: App;
	/** 卡片正文区（编辑器挂点） */
	hostEl: HTMLElement;
	/** 用 component.addChild / removeChild 托管编辑器生命周期 */
	component: Component;
	file: TFile;
	initialValue: string;
	handlers: EmbeddedEditorHandlers;
}

/**
 * Kanban 同款：给编辑器一个「app 代理」，把 `vault.config` 的行号 / 折叠开关强制关掉，
 * 避免核心编辑器在卡片里显示行号栏或折叠箭头。
 */
function createEditorAppProxy(app: App): App {
	try {
		return new Proxy(app as any, {
			get(target, prop, receiver) {
				if (prop === 'vault') {
					return new Proxy((target as any).vault, {
						get(vaultTarget, vaultProp, vaultReceiver) {
							if (vaultProp === 'config') {
								return new Proxy(
									(vaultTarget as any).config,
									{
										get(configTarget, configProp, configReceiver) {
											if (
												[
													'showLineNumber',
													'foldHeading',
													'foldIndent',
												].includes(configProp as string)
											) {
												return false;
											}
											return Reflect.get(
												configTarget,
												configProp,
												configReceiver,
											);
										},
									},
								);
							}
							return Reflect.get(
								vaultTarget,
								vaultProp,
								vaultReceiver,
							);
						},
					});
				}
				return Reflect.get(target, prop, receiver);
			},
		}) as App;
	} catch {
		return app;
	}
}

export async function mountEmbeddedEditor(
	options: MountEmbeddedEditorOptions,
): Promise<EmbeddedEditorHandle | null> {
	const CoreClass = getCoreMarkdownEditorClass(options.app);
	if (!CoreClass) {
		return null;
	}

	const { app, hostEl, component, file, initialValue, handlers } = options;

	try {
		const appProxy = createEditorAppProxy(app);
		let editorInstance: any = null;
		let destroyed = false;
		let blurred = false;
		let previousActiveEditor: unknown = null;
		/** 链接导航窗口的截止时刻（`Date.now()` 口径）；0 = 不在窗口内。 */
		let linkNavigationUntil = 0;

		const controller: any = {
			app: appProxy,
			// 供依赖 `workspace.activeEditor` 的第三方插件做「点的是不是这个编辑器」
			// 判定（Text Popup 的放大图标即按 `containerEl.contains(actionEl)` 认领）。
			// 与 `app: appProxy` 并列补齐，且不动任何现有行为 —— 当前无人读它
			// （[[Plan-20261031-062122]] 步骤 3）。
			containerEl: hostEl,
			showSearch: noop,
			toggleMode: noop,
			onMarkdownScroll: noop,
			getMode: () => 'source',
			scroll: 0,
			editMode: null,
			get editor() {
				return editorInstance?.editor ?? null;
			},
			get file() {
				return file;
			},
			get path() {
				return file.path;
			},
		};

		// 🔴 焦点登记：不设 activeEditor 就没有 [[ / # 补全弹窗与移动端工具栏。
		// 挂载时立即登记一次（不依赖 focus 事件，因为窗口未获焦时 focus 可能不派发），
		// 并在 focus 里再登记；Kanban 同款延后一拍再登记，防止核心把它重置。
		let hasCapturedPrevious = false;
		const registerActiveEditor = () => {
			if (blurred || destroyed) {
				return;
			}
			if (!hasCapturedPrevious) {
				try {
					previousActiveEditor =
						(app.workspace as any).activeEditor ?? null;
				} catch {
					previousActiveEditor = null;
				}
				hasCapturedPrevious = true;
			}
			try {
				(app.workspace as any).activeEditor = controller;
			} catch {
				/* ignore */
			}
			window.setTimeout(() => {
				if (blurred || destroyed) {
					return;
				}
				try {
					(app.workspace as any).activeEditor = controller;
				} catch {
					/* ignore */
				}
			}, 0);
		};

		// 用类表达式 + `any` 承接：核心编辑器类的构造签名 / 原型方法都不可静态得知。
		const IotoTaskEmbeddedEditor: any = class extends (CoreClass as any) {
			isIotoTaskEditor = true;

			buildLocalExtensions(): Extension[] {
				const coreExtensions: Extension[] = [
					...(super.buildLocalExtensions?.() ?? []),
				];
				// 我们的 keymap 必须排在核心扩展**之前**：同为 Prec.highest 时，
				// CM6 按扩展在数组里的先后决定优先级，排在后面会被核心的 Enter 抢走。
				const extensions: Extension[] = [];

				extensions.push(
					Prec.highest(
						EditorView.domEventHandlers({
							focus: () => {
								blurred = false;
								registerActiveEditor();
								return false;
							},
							blur: () => {
								// 弹窗（如 ioto-settings 的出链 FuzzySuggestModal）会抢焦点，
								// 但 Obsidian 在弹窗关闭后会把焦点还给进入前的元素
								// （Research-20261003-100337 §3.3）。因此延后一拍再看焦点去向：
								// 落进浮层就整体放行（不提交 / 不销毁 / 不还原 activeEditor），
								// 否则按「真正离开」提交。期间不置 blurred=true，保护
								// registerActiveEditor 挂载时那次 setTimeout 的再登记不被短路。
								window.setTimeout(() => {
									if (destroyed) {
										return;
									}
								// 外部写回窗口：挂起 blur（不销毁 / 不还原 / 不提交），
								// 让模板跑完后的 replaceSelection 落在活文档上（方案 A）。
								if (handlers.shouldDeferBlur?.()) {
									handlers.onBlurDeferred?.();
									return;
								}
								// 链接导航失焦：焦点是被「打开链接」这件事带走的（换叶 /
								// 交系统打开），不是用户点到别处 → 只落盘、保持编辑态。
								// 一次性消费：后续真正的「点到别处」照常提交。
								// 宿主未实现该回调（标题 / 续行编辑器）→ 维持原提交语义。
								if (
									Date.now() < linkNavigationUntil &&
									handlers.onLinkNavigationBlur
								) {
									linkNavigationUntil = 0;
									try {
										if (
											(app.workspace as any)
												.activeEditor === controller
										) {
											(app.workspace as any).activeEditor =
												previousActiveEditor;
										}
									} catch {
										/* ignore */
									}
									handlers.onLinkNavigationBlur?.();
									return;
								}
								const activeEl =
										hostEl.ownerDocument
											?.activeElement ?? null;
									if (isOverlayFocusTarget(activeEl)) {
										return;
									}
									blurred = true;
									try {
										if (
											(app.workspace as any)
												.activeEditor === controller
										) {
											(app.workspace as any).activeEditor =
												previousActiveEditor;
										}
									} catch {
										/* ignore */
									}
									handlers.onBlur();
								}, 0);
								return false;
							},
							// IME 组字结束：补排一次（组字期间的 docChanged 已被下面挡掉）
							compositionend: () => {
								handlers.onChange();
								return false;
							},
						}),
					),
				);

				// 自动落盘的变更源：只在**非组字**的文档变更时排期，
				// 否则中文输入的中间态（裸拼音）会被写进笔记。
				extensions.push(
					EditorView.updateListener.of((update) => {
						if (!update.docChanged || destroyed) {
							return;
						}
						if (update.view.composing) {
							return;
						}
						handlers.onChange();
					}),
				);

				return [...extensions, ...coreExtensions];
			}

			updateBottomPadding(): void {
				/* 卡片内不需要核心的底部留白 */
			}
		};

		const editor = new IotoTaskEmbeddedEditor(
			appProxy,
			hostEl,
			controller,
		) as any;
		editorInstance = editor;
		component.addChild(editor);
		controller.editMode = editor;
		editor.set(initialValue ?? '');
		// 把光标落到给定偏移（clamp 到正文长度）；默认落末尾，符合「点开继续写」的直觉。
		const setCursorInternal = (offset: number, scrollIntoView = false) => {
			try {
				const length = Number(editor.cm.state.doc.length);
				const anchor = Math.min(Math.max(offset, 0), length);
				editor.cm.dispatch({
					selection: { anchor, head: anchor },
					scrollIntoView,
				});
			} catch {
				/* ignore */
			}
		};
		try {
			setCursorInternal(Number(editor.cm.state.doc.length));
		} catch {
			/* ignore */
		}
		// 点卡片即视为进入编辑：立刻把 activeEditor 登记到本 controller。
		registerActiveEditor();

		// 核心编辑器的 Enter 有自己的 keymap（同为 Prec.highest 时排在前面，会吃掉
		// 我们的 CM6 keymap），因此改用 hostEl 上的**捕获阶段** keydown：抢在核心之前
		// 拦截我们关心的 4 个键；补全弹窗打开时全部放行（Enter 选中 / Esc 关弹窗 / Tab 翻页）。
		const isSuggestionOpen = () =>
			Boolean(hostEl.ownerDocument?.querySelector('.suggestion-container'));

		const onHostKeyDown = (event: KeyboardEvent) => {
			// IME 组合输入期间一律放行（组合中的 Enter/Tab 不该被我们接管）
			if (event.isComposing) {
				return;
			}
			const cm = editor?.cm as EditorView | undefined;
			if (!cm) {
				return;
			}
			if (isSuggestionOpen()) {
				return;
			}

			// 键位清单：task-view-shortcut-spec.ts
			switch (event.key) {
				case 'Enter':
					// Mod+Enter：优先交给宿主（标题编辑器插 `<br>`，不产生裸换行）。
					// 宿主未实现 `onSoftBreak`（如续写区）→ 维持放行给核心真换行，
					// 语义不变（[[Plan-20261003-222709]] §四.4）。
					if (
						(event.metaKey || event.ctrlKey) &&
						!event.shiftKey &&
						!event.altKey
					) {
						if (handlers.onSoftBreak?.(cm)) {
							event.preventDefault();
							event.stopPropagation();
							return;
						}
						break;
					}
					// 带主修饰键 / Alt 的 Enter（非上面那种）不按「新建同级」处理：
					// 放行后由外层（或核心）决定，避免被当普通 Enter 拆行。
					if (event.metaKey || event.ctrlKey || event.altKey) {
						break;
					}
					if (handlers.onEnter(cm, event.shiftKey)) {
						event.preventDefault();
						event.stopPropagation();
					}
					break;
				case 'Backspace':
					if (
						cm.state.doc.length === 0 &&
						handlers.onDeleteEmpty(cm)
					) {
						event.preventDefault();
						event.stopPropagation();
					}
					break;
				case 'Tab':
					if (handlers.onIndent(event.shiftKey ? -1 : 1, cm)) {
						event.preventDefault();
						event.stopPropagation();
					}
					break;
				case 'Escape':
					handlers.onEscape(cm);
					event.preventDefault();
					event.stopPropagation();
					break;
				default:
					break;
			}
		};
		hostEl.addEventListener('keydown', onHostKeyDown, true);

		// 宿主浮层（quickPanel）保焦点：其按钮是不可聚焦 div，mousedown 会把焦点
		// 移出编辑器 → blur 提交 + `activeEditor` 置空 → Templater 报 "No active editor"。
		// 在捕获阶段阻止默认的「移动焦点」行为；click 仍会照常派发，按钮逻辑不受影响。
		const ownerDoc = hostEl.ownerDocument;
		const onOverlayMouseDown = (event: MouseEvent) => {
			if (isOverlayFocusGuardTarget(event.target as Element | null)) {
				event.preventDefault();
			}
		};
		ownerDoc?.addEventListener('mousedown', onOverlayMouseDown, true);

		// 链接 span 保焦点：点编辑器里的链接不退出编辑态（[[Research-20261012-143254]] §4.1）。
		// 选择器收窄后（[[Research-20261227-075024]]）只对渲染态可点击链接 `preventDefault()`
		// 并开启 linkNavigationUntil；源码态不命中，mousedown 交回 CM6 与核心原生处理（落光标）。
		// 挂在 hostEl（本编辑器专属 DOM）而非共享的 ownerDoc：作用域天然只覆盖本编辑器，
		// 不污染同窗口真 Markdown 编辑器（见同文件 §3.4 说明）。
		const onEditorLinkMouseDown = (event: MouseEvent) => {
			if (isEditorLinkFocusGuardTarget(event.target as Element | null)) {
				event.preventDefault();
				// 开一个短的「链接导航窗口」：紧跟着的 click 会让核心打开链接，
				// 焦点随之被带走（换叶 / 交系统打开）。该 blur 不是「点到别处」，
				// 由 blur 处理器识别并只落盘、保持编辑态（见上）。
				linkNavigationUntil =
					Date.now() + EDITOR_LINK_NAVIGATION_GRACE_MS;
			}
		};
		hostEl.addEventListener('mousedown', onEditorLinkMouseDown, true);

		// 编辑器内的嵌入动作条（核心「放大」「编辑区块」+ Text Popup 图标）：核心「编辑区块」
		// 会在 target 自身的 click 监听里把该 widget 的 DOM 整体换掉，被点的节点当场 detach
		// → 冒泡到卡片时 `target.closest()` 全部返回 null，卡片把这次点击误判成「点了卡片
		// 空白」而 `beginEdit` 跳进**标题编辑态**，把续写编辑器顶掉
		// （[[Research-20261102-051140]] §四·C2）。
		// 必须在**冒泡**阶段（捕获阶段会插到核心图标 handler 之前），且只
		// `stopPropagation()`：核心自己的 handler 已执行完，不受影响。
		const onEmbedActionClick = (event: MouseEvent) => {
			const inActions = event
				.composedPath()
				.some(
					(el) =>
						el instanceof Element &&
						el.classList.contains('embed-actions'),
				);
			if (inActions) {
				event.stopPropagation();
			}
		};
		hostEl.addEventListener('click', onEmbedActionClick, false);

		const getEditorValue = (): string => {
			try {
				if (editor?.cm?.state?.doc) {
					return editor.cm.state.doc.toString();
				}
			} catch {
				/* ignore */
			}
			return '';
		};

		const destroy = () => {
			if (destroyed) {
				return;
			}
			destroyed = true;
			try {
				hostEl.removeEventListener('keydown', onHostKeyDown, true);
			} catch {
				/* ignore */
			}
			try {
				ownerDoc?.removeEventListener(
					'mousedown',
					onOverlayMouseDown,
					true,
				);
			} catch {
				/* ignore */
			}
			try {
				hostEl.removeEventListener(
					'mousedown',
					onEditorLinkMouseDown,
					true,
				);
			} catch {
				/* ignore */
			}
			try {
				hostEl.removeEventListener(
					'click',
					onEmbedActionClick,
					false,
				);
			} catch {
				/* ignore */
			}
			try {
				if ((app.workspace as any).activeEditor === controller) {
					(app.workspace as any).activeEditor = previousActiveEditor;
				}
			} catch {
				/* ignore */
			}
			try {
				component.removeChild(editor);
			} catch {
				/* ignore */
			}
			try {
				hostEl.empty();
			} catch {
				/* ignore */
			}
		};

		const pressKeyInternal = async (
			spec: EntryTemplateKeySpec,
		): Promise<boolean> => {
			if (destroyed) {
				return false;
			}
			const cm = editor?.cm as EditorView | undefined;
			if (!cm) {
				return false;
			}
			const isSemanticKey =
				spec.key === 'Enter' ||
				spec.key === 'Tab' ||
				spec.key === 'Escape';
			if (isSemanticKey) {
				if (!handlers.onKeyAction) {
					return false;
				}
				const result = await handlers.onKeyAction(spec, cm);
				return result === true;
			}
			if (spec.shift || spec.mod) {
				return false;
			}
			const selection = cm.state.selection.main;
			const docLength = cm.state.doc.length;
			const isHighSurrogate = (code: number): boolean =>
				code >= 0xd800 && code <= 0xdbff;
			const isLowSurrogate = (code: number): boolean =>
				code >= 0xdc00 && code <= 0xdfff;
			const computeCursorTarget = (): number | null => {
				const head = selection.head;
				switch (spec.key) {
					case 'ArrowLeft': {
						if (selection.from !== selection.to) {
							return selection.from;
						}
						if (head <= 0) {
							return 0;
						}
						const before = cm.state.sliceDoc(
							Math.max(0, head - 2),
							head,
						);
						if (
							before.length >= 2 &&
							isHighSurrogate(before.charCodeAt(before.length - 2)) &&
							isLowSurrogate(before.charCodeAt(before.length - 1))
						) {
							return head - 2;
						}
						return head - 1;
					}
					case 'ArrowRight': {
						if (selection.from !== selection.to) {
							return selection.to;
						}
						if (head >= docLength) {
							return docLength;
						}
						const after = cm.state.sliceDoc(
							head,
							Math.min(docLength, head + 2),
						);
						if (
							after.length >= 2 &&
							isHighSurrogate(after.charCodeAt(0)) &&
							isLowSurrogate(after.charCodeAt(1))
						) {
							return head + 2;
						}
						return head + 1;
					}
					case 'ArrowUp': {
						const line = cm.state.doc.lineAt(head);
						if (line.number <= 1) {
							return head;
						}
						const previous = cm.state.doc.line(line.number - 1);
						const column = head - line.from;
						return previous.from + Math.min(column, previous.length);
					}
					case 'ArrowDown': {
						const line = cm.state.doc.lineAt(head);
						if (line.number >= cm.state.doc.lines) {
							return head;
						}
						const next = cm.state.doc.line(line.number + 1);
						const column = head - line.from;
						return next.from + Math.min(column, next.length);
					}
					case 'Home':
						return cm.state.doc.lineAt(head).from;
					case 'End':
						return cm.state.doc.lineAt(head).to;
					default:
						return null;
				}
			};
			switch (spec.key) {
				case 'Backspace': {
					if (selection.from !== selection.to) {
						cm.dispatch({
							changes: {
								from: selection.from,
								to: selection.to,
								insert: '',
							},
							selection: { anchor: selection.from },
							scrollIntoView: true,
						});
						return true;
					}
					if (docLength === 0) {
						return handlers.onDeleteEmpty(cm);
					}
					if (selection.from === 0) {
						return true;
					}
					const before = cm.state.sliceDoc(
						Math.max(0, selection.from - 2),
						selection.from,
					);
					let deleteCount = 1;
					if (
						before.length >= 2 &&
						isHighSurrogate(before.charCodeAt(before.length - 2)) &&
						isLowSurrogate(before.charCodeAt(before.length - 1))
					) {
						deleteCount = 2;
					}
					cm.dispatch({
						changes: {
							from: selection.from - deleteCount,
							to: selection.from,
							insert: '',
						},
						selection: { anchor: selection.from - deleteCount },
						scrollIntoView: true,
					});
					return true;
				}
				case 'Delete': {
					if (selection.from !== selection.to) {
						cm.dispatch({
							changes: {
								from: selection.from,
								to: selection.to,
								insert: '',
							},
							selection: { anchor: selection.from },
							scrollIntoView: true,
						});
						return true;
					}
					if (selection.to >= docLength) {
						return true;
					}
					const after = cm.state.sliceDoc(
						selection.to,
						Math.min(docLength, selection.to + 2),
					);
					let deleteCount = 1;
					if (
						after.length >= 2 &&
						isHighSurrogate(after.charCodeAt(0)) &&
						isLowSurrogate(after.charCodeAt(1))
					) {
						deleteCount = 2;
					}
					cm.dispatch({
						changes: {
							from: selection.to,
							to: selection.to + deleteCount,
							insert: '',
						},
						selection: { anchor: selection.to },
						scrollIntoView: true,
					});
					return true;
				}
				case 'ArrowUp':
				case 'ArrowDown':
				case 'ArrowLeft':
				case 'ArrowRight':
				case 'Home':
				case 'End': {
					const target = computeCursorTarget();
					if (target === null) {
						return false;
					}
					cm.dispatch({
						selection: { anchor: target },
						scrollIntoView: true,
					});
					return true;
				}
				default:
					return false;
			}
		};

		return {
			getValue: getEditorValue,
			setValue: (value: string) => {
				try {
					editor.set(value ?? '');
				} catch {
					/* ignore */
				}
			},
			focus: () => {
				try {
					editor.focus();
				} catch {
					/* ignore */
				}
			},
			setCursor: (offset: number, options?: { scrollIntoView?: boolean }) => {
				setCursorInternal(offset, options?.scrollIntoView ?? false);
			},
			containsElement: (el: Element) => {
				try {
					return Boolean(el) && hostEl.contains(el);
				} catch {
					return false;
				}
			},
			insertText: (text: string) => {
				try {
					const cm = editor?.cm as EditorView | undefined;
					if (!cm || destroyed) {
						return;
					}
					const selection = cm.state.selection.main;
					const from = Math.min(selection.from, cm.state.doc.length);
					const to = Math.min(selection.to, cm.state.doc.length);
					cm.dispatch({
						changes: { from, to, insert: text },
						selection: { anchor: from + text.length },
						scrollIntoView: true,
					});
				} catch (error) {
					console.error('[IOTO Task] 内嵌编辑器插入文本失败', error);
				}
			},
			pressKey: async (spec: EntryTemplateKeySpec): Promise<boolean> => {
				try {
					return await pressKeyInternal(spec);
				} catch (error) {
					console.error('[IOTO Task] 内嵌编辑器按键执行失败', error);
					return false;
				}
			},
			getClickableTokenAtCursor: (): EmbeddedClickableToken | null => {
				try {
					if (destroyed) {
						return null;
					}
					const coreEditor = editorInstance?.editor;
					if (
						typeof coreEditor?.getClickableTokenAt !== 'function' ||
						typeof coreEditor?.getCursor !== 'function'
					) {
						return null;
					}
					const token = coreEditor.getClickableTokenAt(
						coreEditor.getCursor(),
					);
					return (token as EmbeddedClickableToken | null) ?? null;
				} catch (error) {
					console.error(
						'[IOTO Task] 读取光标处可点击 token 失败',
						error,
					);
					return null;
				}
			},
			triggerClickableToken: (token: EmbeddedClickableToken): boolean => {
				try {
					if (
						destroyed ||
						typeof editorInstance?.triggerClickableToken !==
							'function'
					) {
						return false;
					}
					editorInstance.triggerClickableToken(token, 'tab');
					return true;
				} catch (error) {
					console.error('[IOTO Task] 触发链接打开失败', error);
					return false;
				}
			},
			getEditorView: (): EditorView | null => {
				try {
					if (destroyed) {
						return null;
					}
					return (editorInstance?.cm as EditorView | undefined) ?? null;
				} catch {
					return null;
				}
			},
			destroy,
		};
	} catch (error) {
		console.error('[IOTO Task] 挂载内嵌编辑器失败，已降级', error);
		try {
			hostEl.empty();
		} catch {
			/* ignore */
		}
		return null;
	}
}
