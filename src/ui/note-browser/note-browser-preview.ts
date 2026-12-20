/**
 * 预览列控制器（[[Plan-20261220-094712]] §三 M1）。
 *
 * 从 `NoteBrowserModal` 拆出的预览相关状态与逻辑（逐字等价搬迁）：
 * 预览栈、嵌入 / PDF / Web / 正文渲染、命中染色与定位、预览内链接委托。
 * 窗口壳、列表、搜索、切换仍由 `NoteBrowserModal` 持有，通过 `NotePreviewHost`
 * 反向取正文、搜索词与列表选中态的写入口。
 */

import {
	Component,
	MarkdownRenderer,
	Platform,
	TFile,
	setIcon,
	type App,
} from 'obsidian';

import { t } from '../../lang/helpter';
import {
	EXCALIDRAW_PLUGIN_ID,
	isExcalidrawFile,
} from '../../tasks-center/excalidraw-target';
import { isLocalFileUrl } from '../../tasks-center/external-links';
import { resolveNoteNameLines } from '../../tasks-center/note-display-name';
import { stripFrontmatter } from '../../tasks-center/markdown-body';
import { syncHeadingColorVars } from '../../tasks-center/preview-theme-vars';
import { resolveHitLine } from '../../tasks-center/search-hit-line';
import {
	applySearchHighlight,
	collectSearchHits,
	stepHitIndex,
} from '../../tasks-center/search-highlight';
import {
	getLeafFolderName,
	type TaskLinksSearchOptions,
} from '../../tasks-center/task-links-index';
import type {
	TaskLinkEntry,
	TaskLinkEntryKind,
} from '../../tasks-center/types';
import {
	canEmbedWeb,
	mountWebPreview,
	type WebPreviewHandle,
} from '../../tasks-center/web-preview';
import type { LinkBrowserModalOptions } from './note-browser-modal';

/** 唯一判据：能当正文渲染的只有 Markdown。非 md 一律走嵌入分支。 */
export function isMarkdownPath(app: App, path: string): boolean {
	const file = app.vault.getAbstractFileByPath(path);
	return file instanceof TFile && file.extension.toLowerCase() === 'md';
}

/** Excalidraw 是否装着且启用：关着的时候改道反而更差（`![[x.excalidraw]]` 只会退化成 md 转写）。 */
function isExcalidrawPluginEnabled(app: App): boolean {
	const plugins = (
		app as unknown as { plugins?: { enabledPlugins?: Set<string> } }
	).plugins;
	return Boolean(plugins?.enabledPlugins?.has(EXCALIDRAW_PLUGIN_ID));
}

/** 绘图当嵌入预览的两个前提：文件是绘图 + 接管它的插件在场。 */
function isExcalidrawPreviewTarget(app: App, path: string): boolean {
	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile) || !isExcalidrawPluginEnabled(app)) {
		return false;
	}
	return isExcalidrawFile({
		extension: file.extension,
		frontmatter: app.metadataCache.getFileCache(file)?.frontmatter,
	});
}

/**
 * 预览正文的命中 span 类名（与 Task View 的 `ioto-task-view__search-hit` 分开）：
 * 两个容器可能同时存在，类名分开才能各自 unwrap / 计数，互不拆台。
 */
const TASK_LINKS_HIT_CLASS = 'ioto-tasks-center__task-links-hit';

/** 当前定位命中的加重类（对应 `--text-selection`）。 */
const HIT_CURRENT_CLASS = 'is-current';

/** pdf 预览态的 bodyEl 状态类（CSS 靠它把 .pdf-embed 撑满）。 */
const PDF_EMBED_STATE_CLASS = 'is-pdf-embed';

/** 预览体里装的是一篇 **Markdown 笔记**：纸面底 / 内边距 / 描边全部挂这个类。 */
const NOTE_PREVIEW_STATE_CLASS = 'is-note-preview';

/** 预览体里装的是**嵌入媒体**（pdf / 图片 / canvas / 音频）：满幅，无纸面。 */
const EMBED_PREVIEW_STATE_CLASS = 'is-embed-preview';

/** 预览体里装的是**Excalidraw 绘图**：嵌入的一种，只多挂一条「加载期遮转写壳」的 CSS 钩子。 */
const EXCALIDRAW_PREVIEW_STATE_CLASS = 'is-excalidraw-preview';

/** 预览体里装的是**网页**（自建 webview）：满幅、无纸面、不参与命中染色。 */
const WEB_PREVIEW_STATE_CLASS = 'is-web-preview';

/** 核心嵌入组件的最小形状（`embedRegistry` 无 d.ts，只声明用到的那几项）。 */
interface CoreEmbed extends Component {
	loadFile(): void;
}

/** 核心嵌入工厂的入参：`displayMode: false` 才会走连续滚动而不是单页快照。 */
interface CoreEmbedContext {
	app: App;
	containerEl: HTMLElement;
	linktext: string;
	sourcePath: string;
	displayMode: boolean;
	showInline: boolean;
	depth: number;
}

type CoreEmbedCreator = (
	context: CoreEmbedContext,
	file: TFile,
	subpath: string,
) => CoreEmbed | null;

interface PreviewFrame {
	entry: TaskLinkEntry;
	kind: TaskLinkEntryKind;
}

/** 预览控制器需要窗口提供的读写面（宿主由 `NoteBrowserModal` 实现）。 */
export interface NotePreviewHost {
	readonly app: App;
	readonly options: LinkBrowserModalOptions;
	readPreviewBody(path: string): Promise<string | null>;
	peekBody(path: string): string | undefined;
	searchTokens(): string[];
	searchOptions(): TaskLinksSearchOptions;
	openEntry(entry: TaskLinkEntry, kind: TaskLinkEntryKind): void;
	openRelatedLinksForEntry(entry: TaskLinkEntry): void;
	isSelfPath(path: string): boolean;
	entryForPath(
		path: string,
		kind: TaskLinkEntryKind,
	): TaskLinkEntry | null;
	setSplitView(open: boolean): void;
	requestBack(): void;
	isAlive(): boolean;
}

export class NotePreviewPane {
	private readonly host: NotePreviewHost;
	/** 预览栈：空 = 列表态（窄），非空 = 展开态（两栏 / 手机换页）。 */
	private previewStack: PreviewFrame[] = [];
	private previewComponent: Component | null = null;
	/** 网页帧的 guest 句柄：元素离开 DOM 即销毁，所以只留一个「收尸」入口。 */
	private webPreview: WebPreviewHandle | null = null;
	private previewSourcePath = '';
	/** 竞态令牌：只有最后一次 renderPreview 的结果会被画上去。 */
	private previewToken = 0;
	private previewEl: HTMLElement | null = null;
	private previewTitleEl: HTMLElement | null = null;
	private previewPathEl: HTMLElement | null = null;
	private previewBodyEl: HTMLElement | null = null;
	/** 「查看笔记 / 打开文件」按钮：文案随预览的是 md 还是附件切换。 */
	private previewOpenEl: HTMLButtonElement | null = null;
	/** 「查看相关链接」按钮：只在预览的是任务笔记、且不是本窗口自己时出现。 */
	private previewLinksEl: HTMLButtonElement | null = null;
	/** 当前预览是「附件嵌入」而不是渲染出的正文（决定 `.file-embed` 的点击要不要接管）。 */
	private previewIsEmbed = false;
	/** 当前预览是网页帧：命中细条与正文染色都要停（网页里没有可染色的 DOM 文本）。 */
	private previewIsWeb = false;
	/** 盯着 `.pdf-embed` 内联高度的观察器：核心缩放 / 窗口变化时会重算页高。 */
	private pdfHeightObserver: MutationObserver | null = null;
	/** 预览正文的命中集合：只由 `refreshPreviewHits` 一次算出，染色与计数共用。 */
	private hitEls: HTMLElement[] = [];
	private hitIndex = -1;
	private activeHitEl: HTMLElement | null = null;
	private hitBarEl: HTMLElement | null = null;
	private hitCountEl: HTMLElement | null = null;
	private hitPrevEl: HTMLButtonElement | null = null;
	private hitNextEl: HTMLButtonElement | null = null;

	constructor(host: NotePreviewHost) {
		this.host = host;
	}

	hasPreview(): boolean {
		return this.previewStack.length > 0;
	}

	isWebPreview(): boolean {
		return this.previewIsWeb;
	}

	/** 同一条外链再点一次不重建 guest 的判据（列表点击 / 方向键共用）。 */
	isShowingWebEntry(entry: TaskLinkEntry, kind: TaskLinkEntryKind): boolean {
		const top = this.previewStack[this.previewStack.length - 1];
		return (
			kind === 'external' &&
			this.previewIsWeb &&
			top?.entry.path === entry.path
		);
	}

	/**
	 * 这条外链能不能在这扇窗里看（§1.1 D1/D4）：
	 * - 所有 `file:` 都不进网页帧，交系统默认应用（[[Plan-20261111-204341]] 方案 A）；
	 *   库内文件仍先经 `targetPath` 分支走内部预览，不经过这里；
	 * - 手机 / 无 `webview` 标签的宿主一票否决（`canEmbedWeb`，判据取预览体自己的 document）。
	 */
	canPreviewExternal(entry: TaskLinkEntry): boolean {
		const doc = this.previewBodyEl?.ownerDocument;
		return (
			entry.kind === 'external' &&
			!isLocalFileUrl(entry.path) &&
			Platform.isDesktopApp &&
			doc !== undefined &&
			canEmbedWeb(this.host.app, doc)
		);
	}

	/** 列表条目 / 父级药丸 → 预览（栈重置为深度 1）。 */
	openFromList(entry: TaskLinkEntry, kind: TaskLinkEntryKind): void {
		this.previewStack = [{ entry, kind }];
		this.host.setSplitView(true);
		this.renderPreview();
	}

	/** 预览内双链 → 压栈（深度 +1），列表高亮不变。 */
	pushPreview(entry: TaskLinkEntry, kind: TaskLinkEntryKind): void {
		this.previewStack.push({ entry, kind });
		this.host.setSplitView(true);
		this.renderPreview();
	}

	/** 深度 >1 退一层并重画，返回 true；深度 1 交给窗口收起预览。 */
	popFrame(): boolean {
		if (this.previewStack.length > 1) {
			this.previewStack.pop();
			this.renderPreview();
			return true;
		}
		return false;
	}

	/** 收起预览：清掉栈 / 令牌 / 预览体 / 命中集合，并摘掉分栏态。 */
	collapse(): void {
		this.previewStack = [];
		this.previewToken += 1;
		this.host.setSplitView(false);
		this.disposePreviewComponent();
		this.previewBodyEl?.empty();
		this.clearPdfEmbedState(this.previewBodyEl);
		this.previewSourcePath = '';
		// 布尔原本就在这里归零；顺手把两个状态类也摘干净（预览体此时 `display:none`，
		// 摘类只为不让「上一轮是哪一类」漏到下一轮的第一帧）。
		this.setPreviewKind('none');
		// 命中集合随正文一起作废（细条按 previewStack 为空自动隐藏）。
		this.resetPreviewHits();
	}

	/** 拆壳时的预览清理：先禁用后续异步回调（令牌递增）再拆 DOM 引用。 */
	reset(): void {
		this.disposePreviewComponent();
		this.previewStack = [];
		// 清空之前先让飞行中的 paintPreviewBody 作废，否则 A 的正文会画进 B 的窗口。
		this.previewToken += 1;
		this.previewSourcePath = '';
		// 逻辑布尔与三类状态类一起归零（唯一写入口；此时 bodyEl 还在，摘得掉）。
		this.setPreviewKind('none');
		this.resetPreviewHits();
		this.previewEl = null;
		this.previewTitleEl = null;
		this.previewPathEl = null;
		this.previewBodyEl = null;
		this.previewOpenEl = null;
		this.previewLinksEl = null;
		this.hitBarEl = null;
		this.hitCountEl = null;
		this.hitPrevEl = null;
		this.hitNextEl = null;
	}

	/** 切换飞行中禁用「查看相关链接」按钮（与其他标题图标同步）。 */
	setLinksBusy(busy: boolean): void {
		const buttonEl = this.previewLinksEl;
		if (!buttonEl) {
			return;
		}
		buttonEl.disabled = busy;
		if (busy) {
			buttonEl.setAttribute('aria-busy', 'true');
		} else {
			buttonEl.removeAttribute('aria-busy');
		}
	}

	/** 预览列常驻 DOM（列表态整列 display:none），只换里面的内容。 */
	mount(parentEl: HTMLElement): void {
		this.previewEl = parentEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview',
		});

		const headerEl = this.previewEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-header',
		});
		const backEl = headerEl.createEl('button', {
			cls: 'clickable-icon',
			attr: {
				type: 'button',
				'aria-label': t('taskLinks.preview.back'),
			},
		});
		setIcon(backEl, 'arrow-left');
		backEl.addEventListener('click', () => {
			this.host.requestBack();
		});

		const metaEl = headerEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-meta',
		});
		this.previewTitleEl = metaEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-title',
		});
		this.previewPathEl = metaEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-path',
		});

		// 两个文字按钮包一层：窄窗 / 平板下只有 meta 收缩，按钮整块不折行
		// （调研 §2.4 的 640px 行；容器规则见 styles.css）。
		const actionsEl = headerEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-actions',
		});
		const linksEl = actionsEl.createEl('button', {
			cls: 'ioto-tasks-center__task-links-preview-links',
			text: t('taskLinks.preview.openLinks'),
			attr: { type: 'button' },
		});
		this.previewLinksEl = linksEl;
		// 默认收起：显隐只由 `syncPreviewLinksButton` 决定（与标题/路径同一时机）。
		linksEl.toggle(false);
		linksEl.addEventListener('click', () => {
			const top = this.previewStack[this.previewStack.length - 1];
			if (top) {
				this.host.openRelatedLinksForEntry(top.entry);
			}
		});

		const openEl = actionsEl.createEl('button', {
			cls: 'ioto-tasks-center__task-links-preview-open',
			text: t('taskLinks.preview.openNote'),
			attr: { type: 'button' },
		});
		this.previewOpenEl = openEl;
		openEl.addEventListener('click', () => {
			const top = this.previewStack[this.previewStack.length - 1];
			if (top) {
				this.host.openEntry(top.entry, top.kind);
			}
		});

		// 定位细条：常驻 DOM、只在「有查询 + 预览开」时显示，避免正文随输入跳动。
		const hitsEl = this.previewEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-hits is-hidden',
		});
		this.hitPrevEl = createHitButton(
			hitsEl,
			'chevron-up',
			t('taskLinks.preview.matchPrev'),
			() => {
				this.stepHit(-1);
			},
		);
		this.hitNextEl = createHitButton(
			hitsEl,
			'chevron-down',
			t('taskLinks.preview.matchNext'),
			() => {
				this.stepHit(1);
			},
		);
		this.hitCountEl = hitsEl.createSpan({
			cls: 'ioto-tasks-center__task-links-hit-count',
		});
		this.hitBarEl = hitsEl;

		this.previewBodyEl = this.previewEl.createDiv({
			cls: 'ioto-tasks-center__task-links-preview-body markdown-rendered',
		});
		this.attachPreviewLinkDelegate(this.previewBodyEl);
	}

	renderPreview(): void {
		const top = this.previewStack[this.previewStack.length - 1];
		const bodyEl = this.previewBodyEl;
		if (!top || !bodyEl) {
			return;
		}

		const token = (this.previewToken += 1);

		// 每帧换一个宿主管子：Modal 不是 Component（公共 d.ts 无 addChild），
		// 所以自建 Component 并自行 load/unload，换页/关窗都立即回收。
		this.disposePreviewComponent();
		const component = new Component();
		component.load();
		this.previewComponent = component;

		this.previewSourcePath = top.entry.path;
		const useAlias = Boolean(this.host.options.useNoteAliasTitle);
		const lines =
			useAlias && top.kind !== 'external'
				? resolveNoteNameLines(top.entry.title, top.entry.alias)
				: { primary: top.entry.title };
		this.previewTitleEl?.setText(lines.primary);
		this.previewTitleEl?.setAttr('title', lines.primary);
		// 与列表第二行同一口径（[[Plan-20261029-095917]] §3.2）；
		// 空串会留一条空白行，必须整个收掉。
		// 外部条目没有「叶子文件夹」：`getLeafFolderName('https://a/b')` 会算出 `a`，
		// 是纯噪音。网页帧没有地址栏（§1.1 D2），路径行就是地址栏 → 直接写完整 URL
		// （`.task-links-preview-path` 已有 ellipsis，撑不破头部）。
		const folder =
			top.kind === 'external' ? '' : getLeafFolderName(top.entry.path);
		const pathLine =
			top.kind === 'external'
				? top.entry.path
				: [lines.secondary, folder].filter(Boolean).join(' · ');
		this.previewPathEl?.setText(pathLine);
		this.previewPathEl?.toggle(pathLine.length > 0);
		this.syncPreviewLinksButton(top);

		// 网页帧：必须在 `asEmbed` 之前分叉 —— 外链的 `path` 是 URL，
		// `isMarkdownPath` 恒 false，会误落「嵌入」分支去渲染 `![[https://…]]`。
		if (top.kind === 'external') {
			this.previewOpenEl?.setText(t('taskLinks.preview.openWeb'));
			this.paintWebPreview(top, token);
			return;
		}

		const asEmbed =
			!isMarkdownPath(this.host.app, top.entry.path) ||
			isExcalidrawPreviewTarget(this.host.app, top.entry.path);
		this.previewOpenEl?.setText(
			t(asEmbed ? 'taskLinks.preview.openFile' : 'taskLinks.preview.openNote'),
		);

		// 非 md / 绘图：整件事交给核心 embedRegistry 与 Excalidraw 的 post processor，
		// 必须在 `cached` 判断之前分流，否则会先落「正在加载…」再落乱码。
		if (asEmbed) {
			this.paintEmbedPreview(top, component);
			return;
		}

		const cached = this.host.peekBody(top.entry.path);
		if (cached === undefined) {
			bodyEl.empty();
			// 上一帧若是 pdf：类名与内联一页高都还挂着，加载态会先闪一张一页高、
			// 没有 pdf 内容的纸；这里一并清掉，与 `paintPreviewBody` 同口径。
			this.clearPdfEmbedState(bodyEl);
			this.setPreviewKind('note');
			// 加载态没有正文：计数必须归零，否则上一篇的 N 会挂在新页上。
			this.resetPreviewHits();
			bodyEl.createDiv({
				cls: 'ioto-tasks-center__task-links-empty',
				text: t('taskLinks.state.loading'),
			});
			void this.host.readPreviewBody(top.entry.path).then((raw) => {
				this.paintPreviewBody(raw, component, token);
			});
			return;
		}

		this.paintPreviewBody(cached, component, token);
	}

	/**
	 * 「查看相关链接」按钮的显隐。判据三条全满足才出现：
	 * 1. 入口层注入了 `buildSnapshot`（缺省 = 本窗口不支持切换）；
	 * 2. 当前帧是**任务笔记**（输入/输出/成果、附件、绘图都没有「相关链接窗口」）；
	 * 3. 不是本窗口自己（B 的正文链回 A 时不该出现，点了只会白闪一次）。
	 *
	 * 用 `toggle()` 而不是加 `is-hidden`：隐藏时右侧按钮顺位左移，不留空洞
	 * （与标题下路径行同一手法）。
	 */
	private syncPreviewLinksButton(top: PreviewFrame): void {
		this.previewLinksEl?.toggle(
			Boolean(this.host.options.openTaskLinks || this.host.options.buildSnapshot) &&
				top.kind === 'task' &&
				!this.host.isSelfPath(top.entry.path),
		);
	}

	/** 卸载当前预览的宿主管子（连同它带起的嵌入子组件一起回收）。 */
	private disposePreviewComponent(): void {
		// 页高观察器挂在上一个宿主管子上，跟它一起作废。
		this.disposePdfHeightObserver();
		// 网页帧的 guest 只认元素：元素一摘就回收。必须在前面的 `return` 之前 ——
		// 网页帧没有 previewComponent，早退会把 guest 漏成孤儿（进程泄漏）。
		this.webPreview?.destroy();
		this.webPreview = null;
		if (!this.previewComponent) {
			return;
		}

		this.previewComponent.unload();
		this.previewComponent = null;
	}

	private paintPreviewBody(
		raw: string | null,
		component: Component,
		token: number,
	): void {
		const bodyEl = this.previewBodyEl;
		// 最后一帧胜出：换页过快时旧结果直接丢弃。
		if (!bodyEl || token !== this.previewToken) {
			return;
		}

		bodyEl.empty();
		// pdf 切回 md：`empty()` 不清类名与内联高度，残留会让 pdf 的撑满规则与
		// 「一页高」基准继续挂在正文上。
		this.clearPdfEmbedState(bodyEl);
		// 弹窗是 `body > .modal-container`，取不到只赋在 `.app-container` 上的标题色；
		// 把主题侧的解析值抄到预览体上，标题色才会跟主题（[[Plan-20261103-150245]] C2）。
		syncHeadingColorVars(bodyEl);
		// 先归零再渲染：MarkdownRenderer 的基础 DOM 同步 append，异步补齐的图片只撑高。
		bodyEl.scrollTop = 0;
		// 已挂载的旧内容要跟着换身份（缓存命中时 renderPreview 不经过加载态）。
		this.setPreviewKind('note');
		if (raw === null) {
			bodyEl.createDiv({
				cls: 'ioto-tasks-center__task-links-empty',
				text: t('taskLinks.preview.missing'),
			});
			this.resetPreviewHits();
			return;
		}

		void MarkdownRenderer.render(
			this.host.app,
			stripFrontmatter(raw),
			bodyEl,
			this.previewSourcePath,
			component,
		);
		// 🔴 同步阶段立即染色：核心的基础 DOM 已经 append 完毕；塞进 `.then` 会等
		// 数学 / mermaid 后处理器，那时再切文本反而会踩坏渲染结果。
		this.refreshHits({ resetIndex: true, locate: true });
	}

	/**
	 * 非 md 预览：整件事交给核心 embedRegistry 分派（pdf / 图片 / 音视频 / canvas /
	 * 未知类型降级），插件不写类型分支。`sourcePath` 传条目自身路径，让核心按相对
	 * 路径解析这个全路径嵌入串。
	 */
	private paintEmbedPreview(frame: PreviewFrame, component: Component): void {
		const bodyEl = this.previewBodyEl;
		if (!bodyEl) {
			return;
		}

		const drawing = isExcalidrawPreviewTarget(this.host.app, frame.entry.path);
		this.setPreviewKind(drawing ? 'embed-drawing' : 'embed');
		bodyEl.empty();
		this.clearPdfEmbedState(bodyEl);
		bodyEl.scrollTop = 0;
		// 细条按「有查询」才显示；嵌入分支没有可染色的文本，必须显式归零否则挂 0/0。
		this.resetPreviewHits();

		// pdf 单独一支：核心的 MarkdownRenderer 会给内嵌传 displayMode: true，
		// 那条路是「单页快照」——页面滚不动（[[Plan-20261029-061938]] §三）。
		if (this.paintPdfPreview(frame, component)) {
			return;
		}

		void MarkdownRenderer.render(
			this.host.app,
			`![[${frame.entry.path}]]`,
			bodyEl,
			frame.entry.path,
			component,
		);
	}

	/**
	 * pdf：向核心 embedRegistry 要同一个 creator，但把 `displayMode` 压成 false，
	 * 拿到普通 pdf.js 视图（`.pdf-viewer-container` 内部连续滚动）。
	 * 返回 false = 没接住（非 pdf / creator 取不到 / 抛错），调用方回落到整篇嵌入。
	 */
	private paintPdfPreview(frame: PreviewFrame, component: Component): boolean {
		const bodyEl = this.previewBodyEl;
		if (!bodyEl) {
			return false;
		}

		const file = this.host.app.vault.getAbstractFileByPath(frame.entry.path);
		if (!(file instanceof TFile) || file.extension.toLowerCase() !== 'pdf') {
			return false;
		}

		// `embedRegistry` 不在公共 d.ts；与本插件 embedded-editor.ts 同一口径取内部 API。
		// 这里只声明用到的那一小块形状，避免把整个 app 退化成 any。
		const registry = (
			this.host.app as unknown as {
				embedRegistry?: {
					getEmbedCreator?: (target: TFile) => CoreEmbedCreator | undefined;
				};
			}
		).embedRegistry;
		const creator = registry?.getEmbedCreator?.(file);
		if (typeof creator !== 'function') {
			return false;
		}

		try {
			// 宿主必须是自己建的 div：MarkdownRenderer 会把嵌入包进 <p>，
			// `<p>` 的上下 margin 会让预览体多出几十 px 外层滚动。
			const hostEl = bodyEl.createDiv();
			const embed = creator(
				{
					app: this.host.app,
					containerEl: hostEl,
					linktext: frame.entry.path,
					sourcePath: frame.entry.path,
					displayMode: false,
					showInline: false,
					depth: 1,
				},
				file,
				'',
			);
			if (!embed) {
				hostEl.remove();
				return false;
			}

			component.addChild(embed);
			void embed.loadFile();
			bodyEl.addClass(PDF_EMBED_STATE_CLASS);
			this.syncPdfBodyHeight(hostEl, bodyEl);
			return true;
		} catch (error) {
			console.error('[IOTO Task Center] pdf 嵌入失败，回落整篇嵌入', error);
			bodyEl.empty();
			this.clearPdfEmbedState(bodyEl);
			return false;
		}
	}

	/**
	 * 把「一页高」交给预览体当高度基准（[[Report-20261029-063733]]）。
	 *
	 * 一页高只能问核心：`displayMode: false` 的 pdf 嵌入会把 pdf.js 按当前宽度算出
	 * 的「页高 + 工具栏」写进自己的内联 `height`（宿主 div 就是 `.pdf-embed`）。
	 * 把这个值写到预览体上之后，预览体的 flex-basis = 一页高：
	 * - 屏幕够高 → 弹窗长到一页高，整页可见；
	 * - 屏幕不够高 → `.modal` 的 `max-height` 兜底，预览体被 flex 收缩到可用高度。
	 *
	 * 之前的写法只靠 `.pdf-embed { height: 100% }`，预览体没有高度基准，整列高度被
	 * 左栏（链接列表）的行数决定，pdf 只剩两百多 px。
	 *
	 * 页高会随缩放 / 窗口宽度变，所以跟着内联样式同步，不缓存成常量。
	 */
	private syncPdfBodyHeight(hostEl: HTMLElement, bodyEl: HTMLElement): void {
		const sync = (): void => {
			const pageHeight = Number.parseFloat(hostEl.style.height);
			// 核心还没算出页高：留给下一次 style 变更回调。
			if (!Number.isFinite(pageHeight) || pageHeight <= 0) {
				return;
			}
			bodyEl.style.height = `${pageHeight}px`;
		};

		sync();
		this.disposePdfHeightObserver();
		const observer = new MutationObserver(sync);
		observer.observe(hostEl, {
			attributes: true,
			attributeFilter: ['style'],
		});
		this.pdfHeightObserver = observer;
	}

	/** pdf 态的两项副作用（状态类 + 预览体高度基准）总是一起收，漏一个就会带回旧高度。 */
	private clearPdfEmbedState(bodyEl: HTMLElement | null): void {
		this.disposePdfHeightObserver();
		if (!bodyEl) {
			return;
		}

		bodyEl.removeClass(PDF_EMBED_STATE_CLASS);
		bodyEl.setCssProps({ height: '' });
	}

	private disposePdfHeightObserver(): void {
		this.pdfHeightObserver?.disconnect();
		this.pdfHeightObserver = null;
	}

	/**
	 * 网页帧（[[Research-20261102-143206]] §5.2）。
	 *
	 * 三件事必须**一起**做，漏一件就把脏状态带进下一帧：
	 * 1. `setPreviewKind('web')` → 命中细条与染色同时停（网页没有可染色的 DOM 文本）；
	 * 2. `clearPdfEmbedState` → 上一帧若是 pdf，内联「一页高」还挂在预览体上，
	 *    不清掉 webview 会撑在一个旧高度里；
	 * 3. `resetPreviewHits` → 否则细条会挂着上一篇的 `N/0`。
	 */
	private paintWebPreview(frame: PreviewFrame, token: number): void {
		const bodyEl = this.previewBodyEl;
		if (!bodyEl) {
			return;
		}

		this.setPreviewKind('web');
		bodyEl.empty();
		this.clearPdfEmbedState(bodyEl);
		bodyEl.scrollTop = 0;
		this.resetPreviewHits();

		// 能力探测兜一道：入口（`canPreviewExternal`）已经拦过，这里防「帧来源变更」
		// 以后出现一条没人守的入口 —— 宁可给卡片，也不要一片空白。
		if (!canEmbedWeb(this.host.app, bodyEl.ownerDocument)) {
			this.renderWebPreviewFallback('');
			return;
		}

		this.webPreview = mountWebPreview(
			this.host.app,
			bodyEl,
			frame.entry.path,
			{
				onFail: (description) => {
					// 最后一帧胜出：换页过快时旧 guest 的失败不该画在新帧上。
					if (token !== this.previewToken || !this.host.isAlive()) {
						return;
					}
					this.renderWebPreviewFallback(description);
				},
			},
		);
	}

	/**
	 * 打不开的兜底卡片（research §八·4）。
	 *
	 * 只给「重试」：「在浏览器中打开」是头部按钮的固定语义（§1.1 D2），卡片里再放一个
	 * 同义按钮会让用户以为是两件事。重试 = 重画这一帧（`renderPreview` 会先
	 * `disposePreviewComponent` 把旧 guest 收掉，不会漏进程）。
	 */
	private renderWebPreviewFallback(description: string): void {
		const bodyEl = this.previewBodyEl;
		if (!bodyEl) {
			return;
		}

		bodyEl.empty();
		const cardEl = bodyEl.createDiv({
			cls: 'ioto-tasks-center__task-links-web-fallback',
		});
		cardEl.createDiv({
			cls: 'ioto-tasks-center__task-links-web-fallback-title',
			text: t('taskLinks.preview.webFailed'),
		});
		if (description) {
			// 具体错误码（ERR_NAME_NOT_RESOLVED / ERR_CONNECTION_REFUSED）帮用户判断
			// 「是不是地址打错了」，但不抢主文案的位置。
			cardEl.createDiv({
				cls: 'ioto-tasks-center__task-links-web-fallback-detail',
				text: description,
			});
		}
		const retryEl = cardEl.createEl('button', {
			cls: 'ioto-tasks-center__task-links-web-fallback-retry',
			text: t('taskLinks.preview.webRetry'),
			attr: { type: 'button' },
		});
		retryEl.addEventListener('click', () => {
			this.renderPreview();
		});
	}

	/**
	 * 预览体身份（笔记 / 嵌入 / 空）的唯一写入口：逻辑布尔 `previewIsEmbed` 与 DOM
	 * 状态类必须一起变。只加不摘是这类 bug 的老剧本 —— 见 `clearPdfEmbedState` 的注释
	 * （pdf 状态残留会把旧高度 / 旧配色带回下一篇）。
	 */
	private setPreviewKind(
		kind: 'note' | 'embed' | 'embed-drawing' | 'web' | 'none',
	): void {
		const isEmbed = kind === 'embed' || kind === 'embed-drawing';
		this.previewIsEmbed = isEmbed;
		this.previewIsWeb = kind === 'web';
		const bodyEl = this.previewBodyEl;
		if (!bodyEl) {
			return;
		}
		bodyEl.toggleClass(NOTE_PREVIEW_STATE_CLASS, kind === 'note');
		bodyEl.toggleClass(EMBED_PREVIEW_STATE_CLASS, isEmbed);
		bodyEl.toggleClass(
			EXCALIDRAW_PREVIEW_STATE_CLASS,
			kind === 'embed-drawing',
		);
		bodyEl.toggleClass(WEB_PREVIEW_STATE_CLASS, kind === 'web');
	}

	// ---------------------------------------------------------------
	// 预览命中高亮与定位（[[Plan-20261028-221530]] §三 S2 / S3）
	// ---------------------------------------------------------------

	/** 重扫的唯一入口：染色 → 收集合 → 定 index → 刷细条 → 按需定位。 */
	refreshHits(options: { resetIndex: boolean; locate: boolean }): void {
		const body = this.previewBodyEl;
		const tokens = this.host.searchTokens();
		// `previewIsEmbed` 一并拦：pdf 的文本层是真文本，扫进去会染色 pdf.js 自己的
		// DOM 并让细条挂出 `N/176`（[[Report-20261029-060022]] 验收 6）。
		// 「仅标题」同理：只按标题过滤时正文不存在语义上的命中，染色会自相矛盾。
		if (
			!body ||
			this.previewStack.length === 0 ||
			this.previewIsEmbed ||
			// 网页帧里没有可染色的 DOM 文本（guest 是独立进程，宿主 querySelector 摸不到）。
			this.previewIsWeb ||
			this.host.searchOptions().scope === 'title'
		) {
			this.resetPreviewHits();
			return;
		}

		// 多词一起染色：区间在共享层合并，所以同一段文字只会被包一次。
		applySearchHighlight(
			body,
			tokens,
			TASK_LINKS_HIT_CLASS,
			this.host.searchOptions(),
		);
		this.activeHitEl?.classList.remove(HIT_CURRENT_CLASS);
		this.activeHitEl = null;
		// 计数只取这一个数组：再跑一遍正则就会出现「计数与画面不一致」。
		this.hitEls =
			tokens.length > 0 ? collectSearchHits(body, TASK_LINKS_HIT_CLASS) : [];
		if (options.resetIndex) {
			this.hitIndex = this.hitEls.length > 0 ? 0 : -1;
		}
		if (this.hitIndex >= this.hitEls.length) {
			this.hitIndex = this.hitEls.length > 0 ? this.hitEls.length - 1 : -1;
		}
		this.syncActiveHit();
		this.refreshHitBar();
		if (options.locate && this.hitIndex >= 0) {
			const hit = this.hitEls[this.hitIndex];
			if (hit) {
				this.scrollHitIntoView(hit);
			}
		}
	}

	private resetPreviewHits(): void {
		this.activeHitEl?.classList.remove(HIT_CURRENT_CLASS);
		this.activeHitEl = null;
		this.hitEls = [];
		this.hitIndex = -1;
		this.refreshHitBar();
	}

	/** 细条：有预览且有查询才出现；计数/禁用态一律从 `hitEls` 推。 */
	private refreshHitBar(): void {
		const barEl = this.hitBarEl;
		if (!barEl) {
			return;
		}

		const visible =
			this.previewStack.length > 0 &&
			!this.previewIsEmbed &&
			!this.previewIsWeb &&
			this.host.searchOptions().scope !== 'title' &&
			this.host.searchTokens().length > 0;
		barEl.toggleClass('is-hidden', !visible);

		const total = this.hitEls.length;
		const position = this.hitIndex >= 0 ? this.hitIndex + 1 : 0;
		const args = [String(position), String(total)];
		this.hitCountEl?.setText(t('taskLinks.preview.matchCount', args));
		this.hitCountEl?.setAttribute(
			'aria-label',
			t('taskLinks.preview.matchCountLabel', args),
		);
		const disabled = total === 0;
		if (this.hitPrevEl) {
			this.hitPrevEl.disabled = disabled;
		}
		if (this.hitNextEl) {
			this.hitNextEl.disabled = disabled;
		}
	}

	/** 只换 `is-current`：不做 querySelectorAll 全表改类名。 */
	stepHit(delta: number): void {
		const next = stepHitIndex(this.hitIndex, this.hitEls.length, delta);
		if (next < 0 || next === this.hitIndex) {
			return;
		}
		this.hitIndex = next;
		this.syncActiveHit();
		this.refreshHitBar();
		const hit = this.hitEls[next];
		if (hit) {
			this.scrollHitIntoView(hit);
		}
	}

	/** 只摘旧节点 / 加新节点两个动作。 */
	private syncActiveHit(): void {
		this.activeHitEl?.classList.remove(HIT_CURRENT_CLASS);
		const next =
			this.hitIndex >= 0 ? (this.hitEls[this.hitIndex] ?? null) : null;
		next?.classList.add(HIT_CURRENT_CLASS);
		this.activeHitEl = next;
	}

	/**
	 * 手算 `scrollTop`：命中垂直居中，滚动只发生在 `preview-body` 上
	 * （`scrollIntoView` 会连带滚 `.modal` / 整页，实测把标题栏顶走）。
	 */
	private scrollHitIntoView(hit: HTMLElement): void {
		const body = this.previewBodyEl;
		if (!body) {
			return;
		}
		const bodyRect = body.getBoundingClientRect();
		const hitRect = hit.getBoundingClientRect();
		const delta =
			hitRect.top - bodyRect.top - (body.clientHeight - hitRect.height) / 2;
		const max = Math.max(0, body.scrollHeight - body.clientHeight);
		body.scrollTop = Math.max(0, Math.min(max, body.scrollTop + delta));
	}

	/**
	 * 预览内的链接一律自己接管：核心只在 Markdown View 的预览容器装了这条委托，
	 * 不接管的话双链点了没反应、外链会落进 `<a target="_blank">`（Electron 拒载 file://）。
	 *
	 * 容器常驻、只 `empty()` 子节点，所以监听只挂一次，不会随换页丢失。
	 */
	private attachPreviewLinkDelegate(rootEl: HTMLElement): void {
		rootEl.addEventListener('click', (event) => {
			const target =
				event.target instanceof HTMLElement ? event.target : null;
			const internal = target?.closest('a.internal-link');
			const linktext = internal?.getAttribute('data-href');
			if (internal && linktext) {
				// 挡掉 <a> 默认导航。
				event.preventDefault();
				event.stopPropagation();
				const from = this.previewSourcePath;
				const resolved = from
					? this.host.options.resolvePreviewLink?.(linktext, from)
					: null;
				if (!resolved) {
					// 解析不到（多为尚未创建的新笔记）→ 不动作，也不会误开标签页。
					return;
				}
				const entry = this.host.entryForPath(resolved.path, resolved.kind);
				if (!entry) {
					return;
				}
				this.pushPreview(entry, resolved.kind);
				return;
			}

			const external = target?.closest('a.external-link');
			const href = external?.getAttribute('href');
			if (href) {
				event.preventDefault();
				event.stopPropagation();
				this.host.options.openExternalLink?.(href);
			}
		});

		/**
		 * 未知类型（zip/docx…）由核心降级成 .file-embed（图标+文件名），它自己的点击
		 * 走 openLinkText → 文件会开在弹窗背后的标签页。核心的监听挂在卡片/内层节点上，
		 * 冒泡阶段拦不住，只能用捕获阶段抢先。
		 */
		rootEl.addEventListener(
			'click',
			(event) => {
				if (!this.previewIsEmbed) {
					return; // 只在「预览的就是这个附件」时才接管，正文里嵌别的附件不拦
				}
				const target =
					event.target instanceof HTMLElement ? event.target : null;
				if (!target?.closest('.file-embed')) {
					return;
				}
				const top = this.previewStack[this.previewStack.length - 1];
				if (!top) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				this.host.openEntry(top.entry, top.kind);
			},
			{ capture: true },
		);
	}

	/**
	 * 当前预览命中所全文行号（[[Plan-20261030-060126]] §三 S2）。
	 *
	 * 门槛（任一不满足 → `null`，全部为已验证的现有判据，与 `refreshPreviewHits`
	 * 的拦截一致）：附件预览 / 仅标题过滤 / 正文 0 命中（标题命中进来的）/
	 * 正文取不到。另加 `entry.path` 对齐：序号只对「正在预览的这篇」有意义。
	 *
	 * `options` 只取 `caseSensitive/wholeWord`——`searchOptions()` 含 `scope`，
	 * 而 `findMatchRanges` 只认 `MatchOptions`。
	 */
	resolveCurrentHitLine(entryPath: string): number | undefined {
		if (
			this.previewIsEmbed ||
			this.host.searchOptions().scope === 'title' ||
			this.hitIndex < 0 ||
			this.hitEls.length === 0 ||
			entryPath !== this.previewSourcePath
		) {
			return undefined;
		}

		const raw = this.host.peekBody(this.previewSourcePath);
		if (raw === undefined) {
			return undefined;
		}

		const tokens = this.host.searchTokens();
		if (tokens.length === 0) {
			return undefined;
		}

		const { caseSensitive, wholeWord } = this.host.searchOptions();
		return (
			resolveHitLine({
				raw,
				tokens,
				hitIndex: this.hitIndex,
				options: { caseSensitive, wholeWord },
			}) ?? undefined
		);
	}
}

/**
 * 命中定位图标按钮：与 Task View 搜索条同口径（`clickable-icon` + `setIcon` +
 * `aria-label`）。用 `clickable-icon` 还能豁免核心 `.is-tablet button:not(.clickable-icon)`
 * 的 padding 覆盖，否则定宽按钮会被撑成胶囊。
 *
 * 只是本文件内的私有小工厂：`ui/` 不依赖 `views/`，所以不 import Task View 那个。
 */
function createHitButton(
	parentEl: HTMLElement,
	icon: string,
	label: string,
	onClick: () => void,
): HTMLButtonElement {
	const btn = parentEl.createEl('button', {
		cls: 'clickable-icon',
		attr: {
			type: 'button',
			'aria-label': label,
			title: label,
		},
	});
	setIcon(btn, icon);
	btn.addEventListener('click', (event) => {
		event.preventDefault();
		onClick();
	});
	return btn;
}
