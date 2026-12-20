/**
 * 任务链接浏览窗口（[[Plan-20261028-154638]] §4.8、[[Plan-20261028-190721]] §3）。
 *
 * 打开类**不 import 任何视图模块**：只收一个快照 Promise、一个点击回调，
 * 以及四个「值注入」句柄（预览内双链解析 / 外链打开 / 就地切换用的快照工厂 /
 * 主动切换用的候选来源）。
 * 因此任务中心没打开时也能用（命令 1），也避免 ui → views 的值级依赖边。
 */

import {
	Component,
	Keymap,
	MarkdownRenderer,
	Modal,
	Notice,
	Platform,
	TFile,
	setIcon,
	type App,
} from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import {
	hideMacWindowButtons,
	restoreMacWindowButtons,
} from './macos-window-buttons';
import { mapWithConcurrency } from '../tasks-center/async';
import {
	EXCALIDRAW_PLUGIN_ID,
	isExcalidrawFile,
} from '../tasks-center/excalidraw-target';
import { isLocalFileUrl } from '../tasks-center/external-links';
import { stripFrontmatter } from '../tasks-center/markdown-body';
import { syncHeadingColorVars } from '../tasks-center/preview-theme-vars';
import { resolveHitLine } from '../tasks-center/search-hit-line';
import {
	applySearchHighlight,
	collectSearchHits,
	stepHitIndex,
	tokenizeQuery,
} from '../tasks-center/search-highlight';
import {
	TASK_LINK_CATEGORIES,
	buildTaskLinkFolderView,
	filterLinkSections,
	findRelaxHintsForCategories,
	getLeafFolderName,
	type LinkBrowserFilterResult,
	type TaskLinkRelaxation,
	type TaskLinksSearchOptions,
	type TaskLinksSearchScope,
} from '../tasks-center/task-links-index';
import type {
	ProjectNoteCategory,
	TaskLinkCategory,
	TaskLinkEntry,
	TaskLinkEntryKind,
} from '../tasks-center/types';
import {
	canEmbedWeb,
	mountWebPreview,
	type WebPreviewHandle,
} from '../tasks-center/web-preview';
import { TaskPickerModal } from './taskPickerModal';
import {
	TaskLinksFilterPopover,
	type TaskLinksFilterState,
} from './task-links-filter-popover';
import { computeListScrollTop } from './task-links-list-nav';

/** 唯一判据：能当正文渲染的只有 Markdown。非 md 一律走嵌入分支。 */
function isMarkdownPath(app: App, path: string): boolean {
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

/** 正文预读并发：列表通常只有个位数到几十条，8 足够且不打满磁盘。 */
const BODY_READ_CONCURRENCY = 8;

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

const TAB_LABEL_KEYS: Record<TaskLinkCategory, TranslationKey> = {
	subtask: 'taskLinks.tabs.subtask',
	input: 'taskLinks.tabs.input',
	output: 'taskLinks.tabs.output',
	outcome: 'taskLinks.tabs.outcome',
	other: 'taskLinks.tabs.other',
	external: 'taskLinks.tabs.external',
};

const EMPTY_KEYS: Record<TaskLinkCategory, TranslationKey> = {
	subtask: 'taskLinks.empty.subtask',
	input: 'taskLinks.empty.input',
	output: 'taskLinks.empty.output',
	outcome: 'taskLinks.empty.outcome',
	other: 'taskLinks.empty.other',
	external: 'taskLinks.empty.external',
};

/** 弹窗可浏览的分类全集：任务链接的 6 类 + 项目笔记的 4 类。 */
export type LinkBrowserCategory = TaskLinkCategory | ProjectNoteCategory;

export interface LinkBrowserCategoryOption {
	key: LinkBrowserCategory;
	labelKey: TranslationKey;
	emptyKey: TranslationKey;
	/** 根 / 文件夹缺失态文案 key；缺省 `taskLinks.state.rootMissing`。 */
	missingKey?: TranslationKey;
}

/** 弹窗接受的最小快照形状：`TaskLinksSnapshot` 结构上直接兼容。 */
export interface LinkBrowserSnapshot {
	taskPath: string;
	taskTitle: string;
	parents: TaskLinkEntry[];
	sections: Partial<Record<LinkBrowserCategory, TaskLinkEntry[]>>;
	missingRoots: Partial<Record<LinkBrowserCategory, string>>;
}

/** 缺省分类配置 = 任务链接现有的 6 类（行为与文案零变化）。 */
const DEFAULT_LINK_BROWSER_CATEGORIES: readonly LinkBrowserCategoryOption[] =
	TASK_LINK_CATEGORIES.map((key) => ({
		key,
		labelKey: TAB_LABEL_KEYS[key],
		emptyKey: EMPTY_KEYS[key],
	}));

/** 开关变更的补丁：字段名用弹窗自己的状态名（私有字段不在 `keyof` 里，不能用 Pick）。 */
interface SearchPatch {
	searchScope?: TaskLinksSearchScope;
	caseSensitive?: boolean;
	wholeWord?: boolean;
}

/** 会被收窄的三个维度 → 文案 key（空态「已收窄」与「放宽提示」共用）。 */
const SCOPE_LABEL_KEYS: Record<'title' | 'body', TranslationKey> = {
	title: 'taskLinks.search.titleOnly',
	body: 'taskLinks.search.bodyOnly',
};

export type { TaskLinkEntryKind } from '../tasks-center/types';

export interface TaskLinksModalOptions {
	snapshot: Promise<LinkBrowserSnapshot>;
	/** `line` = 预览当前命中所全文行号；`undefined` = 普通打开（静默降级）。 */
	onOpenEntry: (
		entry: TaskLinkEntry,
		kind: TaskLinkEntryKind,
		line?: number,
	) => void;
	/** 预览内双链解析（views 层用 metadataCache + roots 判定 kind）。null = 解析不到。 */
	resolvePreviewLink?: (
		linktext: string,
		sourcePath: string,
	) => { path: string; kind: TaskLinkEntryKind } | null;
	/** 预览内外链（views 层负责 `toExternalOpenUrl` + `window.open`）。 */
	openExternalLink?: (href: string) => void;
	/**
	 * 就地切换用：给另一个任务重跑一次快照。缺省 = 不支持切换（按钮不出现）。
	 * 只能由入口层注入：`roots` / `sortMode` / `showProjectName…` 都在那边，
	 * 本文件按「只收快照 + 值注入句柄」的架构不 import 任何视图模块。
	 */
	buildSnapshot?: (taskPath: string) => Promise<LinkBrowserSnapshot>;
	/**
	 * 「切换」图标的候选来源。缺省 = 不支持主动切换（图标不出现）。
	 * 只由入口层注入：`tasksRootPath` 在那边，ui/ 不 import 视图模块。
	 * 用函数而不是数组：窗口可能开着很久，候选要按**点击那一刻**的库状态现取。
	 */
	listSwitchTargets?: () => readonly TFile[];
	/** 分类配置；缺省 = 任务链接现有 6 类。 */
	categories?: readonly LinkBrowserCategoryOption[];
	/** 初始激活分类；缺省 `'subtask'`。 */
	initialCategory?: LinkBrowserCategory;
	/**
	 * 正文预读时机；缺省 `'eager'`（渲染前读完，任务链接旧行为）。
	 * `'background'` = 先渲染壳与计数，正文后台索引完成后自动刷新搜索。
	 */
	bodiesMode?: 'eager' | 'background';
	/** 快照加载失败文案 key；缺省 `'taskLinks.state.error'`。 */
	errorKey?: TranslationKey;
}

interface PreviewFrame {
	entry: TaskLinkEntry;
	kind: TaskLinkEntryKind;
}

export class TaskLinksModal extends Modal {
	private readonly options: TaskLinksModalOptions;
	private readonly categories: readonly LinkBrowserCategoryOption[];
	private readonly initialCategory: LinkBrowserCategory;
	private isActive = false;
	private snapshot: LinkBrowserSnapshot | null = null;
	private bodies = new Map<string, string>();
	/** 后台正文索引是否仍在进行（仅 `bodiesMode: 'background'` 时可能为 true）。 */
	private bodyIndexing = false;
	/** 后台索引的竞态令牌：关窗 / 拆壳时递增，飞行结果随之作废。 */
	private bodyIndexToken = 0;
	private query = '';
	/** 搜索范围 / 大小写 / 全词：三项默认值 = 今天的语义，开窗即回默认。 */
	private searchScope: TaskLinksSearchScope = 'both';
	private caseSensitive = false;
	private wholeWord = false;
	private activeCategory: LinkBrowserCategory;
	private filterResult: LinkBrowserFilterResult<LinkBrowserCategory> | null =
		null;
	/** 重绘只换列表与计数，输入框节点保持复用 → 打字不会丢焦点。 */
	private readonly tabButtons = new Map<LinkBrowserCategory, HTMLButtonElement>();
	/** 「筛选」入口与收窄圆点：开关藏进浮层后，这两个是唯一的状态出口。 */
	private filterButtonEl: HTMLButtonElement | null = null;
	private narrowDotEl: HTMLElement | null = null;
	private filterPopover: TaskLinksFilterPopover | null = null;
	private listEl: HTMLElement | null = null;
	private searchInputEl: HTMLInputElement | null = null;
	/** 预览栈：空 = 列表态（窄），非空 = 展开态（两栏 / 手机换页）。 */
	private previewStack: PreviewFrame[] = [];
	/** 分类 → 最近一次预览的 path；只用于列表高亮，关窗即弃。 */
	private readonly selectedByCategory = new Map<LinkBrowserCategory, string>();
	/** 列表条目节点：选中态同步、回焦与罗文 tabindex 都按 path 查这里。 */
	private readonly itemEls = new Map<string, HTMLButtonElement>();
	private previewComponent: Component | null = null;
	/** 网页帧的 guest 句柄：元素离开 DOM 即销毁，所以只留一个「收尸」入口。 */
	private webPreview: WebPreviewHandle | null = null;
	private previewSourcePath = '';
	/** 竞态令牌：只有最后一次 renderPreview 的结果会被画上去。 */
	private previewToken = 0;
	private bodyEl: HTMLElement | null = null;
	private listColEl: HTMLElement | null = null;
	private previewEl: HTMLElement | null = null;
	private previewTitleEl: HTMLElement | null = null;
	private previewPathEl: HTMLElement | null = null;
	private previewBodyEl: HTMLElement | null = null;
	/** 「查看笔记 / 打开文件」按钮：文案随预览的是 md 还是附件切换。 */
	private previewOpenEl: HTMLButtonElement | null = null;
	/** 「查看相关链接」按钮：只在预览的是任务笔记、且不是本窗口自己时出现。 */
	private previewLinksEl: HTMLButtonElement | null = null;
	/** 标题旁的「切换」图标：图标存在与否 = 本窗口是否支持主动切换。 */
	private switchButtonEl: HTMLButtonElement | null = null;
	/** 满幅态：状态类挂在 `modalEl` 上，`resetShell()` 不清（切换任务要保持）。 */
	private fullscreen = false;
	/** 标题里的全屏图标：`renderTitle()` 每次重建，故只存引用。 */
	private fullscreenButtonEl: HTMLButtonElement | null = null;
	/** 切换单飞位：连点两次只切一次（第二次在 await 期间被挡）。 */
	private switching = false;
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

	constructor(app: App, options: TaskLinksModalOptions) {
		super(app);
		this.options = options;
		this.categories = options.categories?.length
			? [...options.categories]
			: DEFAULT_LINK_BROWSER_CATEGORIES;
		this.initialCategory = options.initialCategory ?? 'subtask';
		this.activeCategory = this.initialCategory;
	}

	onOpen(): void {
		this.isActive = true;
		this.modalEl.addClass('ioto-tasks-center__task-links-modal');
		// 手机靠 mod-lg 拿满屏（核心会同时改底色与 --interactive-normal，接受既定外观）。
		if (Platform.isPhone) {
			this.modalEl.addClass('mod-lg');
		}
		this.setTitle(t('taskLinks.title'));
		this.mountCloseButtonIntoTitle();
		this.contentEl.empty();
		this.renderStatus(t('taskLinks.state.loading'));
		void this.load();
	}

	onClose(): void {
		// 必须先归零：`isAlive()` 是 `isActive && modalEl.isConnected`，飞行中的
		// `switchToTask` 靠它在 `await` 之后立刻收手，不会继续拆已销毁的 DOM。
		this.isActive = false;
		// 后台正文索引在关窗后到达的结果直接作废，不回写已销毁的窗口。
		this.bodyIndexToken += 1;
		this.bodyIndexing = false;
		this.resetShell();
		this.contentEl.empty();
		this.snapshot = null;
		this.filterResult = null;
		this.bodies.clear();
		this.switching = false;
		this.query = '';
		// 每次开窗回默认（不做跨窗口记忆：要记就得进 settings，会把「重置」语义
		// 污染成「改全局配置」，[[Plan-20261029-083909]] §六）。
		this.searchScope = 'both';
		this.caseSensitive = false;
		this.wholeWord = false;
		// 每个窗口状态开窗回默认：全屏不进 settings，也不跨窗口记忆。
		this.fullscreen = false;
		this.modalEl.removeClass('is-fullscreen');
		// 满幅态直接关窗（关闭图标 / Esc 第五段）：按钮是我藏的就还回去。
		if (this.modalEl.hasClass('is-frame-buttons-hidden')) {
			restoreMacWindowButtons();
			this.modalEl.removeClass('is-frame-buttons-hidden');
		}
	}

	/**
	 * 五段式 Esc：浮层 → 搜索词 → 预览 → 全屏 → 关窗（[[Plan-20261102-152437]] §4.6）。
	 *
	 * 浮层是「浮在窗口上的临时层」，比清词更浅，必须先关它；焦点回按钮，
	 * 键盘用户不丢位置。
	 *
	 * 必须覆盖 `onEscapeKey`：核心 Modal 在构造时把 `this.onEscapeKey.bind(this)`
	 * 注册进自己的 scope，而 scope 的处理器由**全局** keymap 在捕获阶段触发，
	 * 插件在 `modalEl` 上加的任何捕获监听都排在它之后（实测先被关窗）。
	 * 覆盖后走的是同一条注册路径，且 `e.defaultPrevented` 会被核心原样尊重。
	 */
	onEscapeKey(event: KeyboardEvent): void {
		event.preventDefault();
		if (this.filterPopover?.isOpen()) {
			this.filterPopover.close({ restoreFocus: true });
			return;
		}
		if (this.query) {
			this.applyQuery('');
			this.searchInputEl?.focus();
			return;
		}

		if (this.previewStack.length > 0) {
			this.collapsePreview();
			return;
		}

		// 键盘用户要有「只退全屏」的路径，否则满幅下 Esc 直接关窗。
		if (this.fullscreen) {
			this.toggleFullscreen();
			return;
		}

		this.close();
	}

	private async load(): Promise<void> {
		let snapshot: LinkBrowserSnapshot | null = null;
		try {
			snapshot = await this.options.snapshot;
		} catch {
			snapshot = null;
		}

		if (!this.isAlive()) {
			return;
		}

		if (!snapshot) {
			this.renderStatus(t(this.options.errorKey ?? 'taskLinks.state.error'));
			return;
		}

		this.snapshot = snapshot;
		if (this.options.bodiesMode === 'background') {
			// 首屏只依赖元数据：先渲染壳与计数，正文后台索引完成后自动刷新。
			this.bodyIndexing = true;
			this.renderShell();
			this.startBackgroundBodyIndex(snapshot);
			return;
		}

		this.bodies = await this.readBodies(
			collectEntryPaths(snapshot, this.categories),
		);
		if (!this.isAlive()) {
			return;
		}

		this.renderShell();
	}

	/** 后台正文索引（项目模式）：完成后合并正文，当前有查询则重跑一次刷新列表。 */
	private startBackgroundBodyIndex(snapshot: LinkBrowserSnapshot): void {
		const token = (this.bodyIndexToken += 1);
		void this.readBodies(
			collectEntryPaths(snapshot, this.categories),
		).then((bodies) => {
			if (token !== this.bodyIndexToken || !this.isAlive()) {
				return;
			}
			for (const [path, content] of bodies) {
				// 保留期间预览懒读进来的正文，再做合并。
				if (!this.bodies.has(path)) {
					this.bodies.set(path, content);
				}
			}
			this.bodyIndexing = false;
			if (this.query) {
				this.applyQuery(this.query);
			} else {
				this.renderList();
			}
		});
	}

	/** 关闭后到达的结果直接丢弃（`isActive` + `isConnected` 双判）。 */
	private isAlive(): boolean {
		return this.isActive && Boolean(this.modalEl.isConnected);
	}

	private async readBodies(
		paths: readonly string[],
	): Promise<Map<string, string>> {
		const bodies = new Map<string, string>();
		await mapWithConcurrency(
			[...new Set(paths)],
			BODY_READ_CONCURRENCY,
			async (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) {
					return;
				}

				if (!isMarkdownPath(this.app, path)) {
					return; // 🔴 二进制不预读：cachedRead 对 pdf 会返回 6.9MB 乱码且不报错
				}

				try {
					bodies.set(path, await this.app.vault.cachedRead(file));
				} catch {
					// 读失败按「没有正文」处理：只影响搜索命中，不该让面板空掉。
				}
			},
		);
		return bodies;
	}

	/** 预览正文：先查预读缓存，未命中才懒读（顺着双链走到的笔记不在 `bodies` 里）。 */
	private async readBody(path: string): Promise<string | null> {
		const cached = this.bodies.get(path);
		if (cached !== undefined) {
			return cached;
		}

		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			return null;
		}

		// 同 readBodies 的白名单：二进制绝不进 `bodies`（`renderPreview` 已在
		// 此之前把非 md 分流到嵌入分支，这里是第二道保险）。
		if (!isMarkdownPath(this.app, path)) {
			return null;
		}

		try {
			const raw = await this.app.vault.cachedRead(file);
			this.bodies.set(path, raw);
			return raw;
		} catch {
			return null;
		}
	}

	private renderStatus(text: string): void {
		this.contentEl.empty();
		this.contentEl.createDiv({
			cls: 'ioto-tasks-center__task-links-empty',
			text,
		});
	}

	/**
	 * 标题行 = 任务名 + 「切换」图标 + 全屏图标（[[卡片笔记-20261102-101357]] 交互 1、
	 * [[Plan-20261102-152437]] §4.3）。
	 *
	 * 不用 `setTitle()`：核心是 `titleEl.setText(...)`，会把图标一起清掉（§3.1）；
	 * 因此标题由本方法独占重建，`onOpen` 的加载态仍用 `setTitle`（那时还没有图标）。
	 */
	private renderTitle(title: string): void {
		this.titleEl.empty();
		this.switchButtonEl = null;
		this.fullscreenButtonEl = null;
		this.titleEl.createSpan({
			cls: 'ioto-tasks-center__task-links-title-text',
			text: title,
		});

		const listTargets = this.options.listSwitchTargets;
		if (listTargets) {
			// `clickable-icon`：图标观感 / hover / 命中区全部走核心，不自己写样式。
			const switchEl = this.titleEl.createEl('button', {
				cls: 'clickable-icon ioto-tasks-center__task-links-switch',
				attr: {
					type: 'button',
					'aria-label': t('taskLinks.switch.label'),
					title: t('taskLinks.switch.label'),
				},
			});
			setIcon(switchEl, 'arrow-right-left');
			switchEl.addEventListener('click', () => {
				this.openTaskPicker();
			});
			this.switchButtonEl = switchEl;
		}

		// 全屏与「能否主动切换」无关：无条件建，顺带在切换任务重建后回放状态。
		const fullscreenEl = this.titleEl.createEl('button', {
			cls: 'clickable-icon ioto-tasks-center__task-links-fullscreen',
			attr: { type: 'button' },
		});
		fullscreenEl.addEventListener('click', () => {
			this.toggleFullscreen();
		});
		this.fullscreenButtonEl = fullscreenEl;
		this.applyFullscreenState();
		this.mountCloseButtonIntoTitle();
	}

	/**
	 * 把核心 Modal 自建的关闭按钮挂进标题行当最后一个 flex 项
	 * （[[Plan-20261102-160223]] §4）。
	 *
	 * 根因：关闭按钮以 `position:absolute` 挂在 `.modal` 上、是标题行的兄弟节点
	 * （当前核心类名 `modal-header-button`，直接子节点；旧版叫 `modal-close-button`），
	 * 与「切换 / 放大」两颗图标不在同一排，间距也不均。
	 *
	 * 关键口径：当前核心把按钮建成构造函数里的**局部变量**、不存实例属性
	 * （解包 app.js 实证），只能按类名从 DOM 找回；找回一次后由本插件持有引用——
	 * `renderTitle()` 的 `titleEl.empty()` 只摘 DOM 不销毁元素，重新 `appendChild`
	 * 后 click 监听（核心绑在元素上）完好。核心已自带 `clickable-icon` 类，
	 * hover/圆角/命中区与旁边两颗一致。
	 *
	 * 找不到按钮（核心未来改名）则静默回退到角标布局，仅失去同排，功能不坏。
	 */
	private closeButtonEl: HTMLElement | null = null;

	private mountCloseButtonIntoTitle(): void {
		const closeEl =
			this.closeButtonEl ??
			this.modalEl.querySelector<HTMLElement>(
				':scope > .modal-header-button',
			);
		if (!closeEl) {
			return;
		}
		this.closeButtonEl = closeEl;
		if (closeEl.parentElement !== this.titleEl) {
			this.titleEl.appendChild(closeEl);
		}
		closeEl.setAttribute('aria-label', t('taskLinks.close.label'));
	}

	/** 按钮外观的唯一写入口：`renderTitle()` 重建与 toggle 都走这里。 */
	private applyFullscreenState(): void {
		const buttonEl = this.fullscreenButtonEl;
		if (!buttonEl) {
			return;
		}
		const label = t(
			this.fullscreen
				? 'taskLinks.fullscreen.exit'
				: 'taskLinks.fullscreen.enter',
		);
		setIcon(buttonEl, this.fullscreen ? 'exit-fullscreen' : 'fullscreen');
		buttonEl.setAttribute('aria-label', label);
		buttonEl.setAttribute('title', label);
		buttonEl.setAttribute('aria-pressed', String(this.fullscreen));
	}

	/**
	 * 全屏 = 铺满 Obsidian 窗口，不是系统级全屏、也不是只把右栏拉满。
	 *
	 * 只做三件事：切状态类、刷按钮外观、关掉可能停在旧坐标上的筛选浮层。
	 * 不重建 `titleEl`：同一颗按钮的两种状态，重建只会丢焦点。
	 */
	private toggleFullscreen(): void {
		this.fullscreen = !this.fullscreen;
		this.modalEl.toggleClass('is-fullscreen', this.fullscreen);
		// macOS：满幅时藏系统红黄绿按钮，标题才能与正文左对齐（[[Plan-20261102-184451]] §C2）。
		// 系统原生全屏（body.is-fullscreen）本来就没按钮，不用我们藏。
		// 用弹窗自己的 document（popout 下 activeDocument 可能指别窗）。
		if (this.fullscreen) {
			const hiddenByUs =
				!this.modalEl.ownerDocument.body.classList.contains(
					'is-fullscreen',
				) && hideMacWindowButtons();
			// 类只在 hide 成功时挂：它是 CSS 让位缩进的豁免开关，宁缩进不遮挡。
			this.modalEl.toggleClass('is-frame-buttons-hidden', hiddenByUs);
		} else if (this.modalEl.hasClass('is-frame-buttons-hidden')) {
			restoreMacWindowButtons();
			this.modalEl.removeClass('is-frame-buttons-hidden');
		}
		this.applyFullscreenState();
		// 浮层是 fixed + 打开那刻取视口坐标：满幅后留在原处会错位。
		this.filterPopover?.close();
	}

	private renderShell(): void {
		const snapshot = this.snapshot;
		if (!snapshot) {
			return;
		}

		// 窗口身份 = 任务名（[[Plan-20261029-143027]] §4.1）：功能名留在命令面板，
		// 窗内不再重复。快照拿不到任务名时回退占位，空标题比功能名更难读。
		this.renderTitle(snapshot.taskTitle || t('taskLinks.title'));

		this.contentEl.empty();
		this.bodyEl = this.contentEl.createDiv({
			cls: 'ioto-tasks-center__task-links-body',
		});
		this.listColEl = this.bodyEl.createDiv({
			cls: 'ioto-tasks-center__task-links-list-col',
		});

		// 任务信息块（只剩父级）放在**左栏内部**而不是 contentEl 顶层：两栏共用同一个
		// 起点，右侧预览才能和左侧信息区顶部严格对齐（[[Report-20261028-200214]]）。
		// 无父级时整块不建，否则 12px 边距会白占一行。
		if (snapshot.parents.length > 0) {
			const infoEl = this.listColEl.createDiv({
				cls: 'ioto-tasks-center__task-links-info',
			});
			const parentRowEl = infoEl.createDiv({
				cls: 'ioto-tasks-center__task-links-parent',
			});
			parentRowEl.createSpan({
				cls: 'ioto-tasks-center__task-links-parent-label',
				text: t('taskLinks.parent.label'),
			});
			for (const parent of snapshot.parents) {
				const parentEl = parentRowEl.createEl('button', {
					cls: 'ioto-tasks-center__task-links-parent-item',
					text: parent.title,
					attr: { type: 'button', title: parent.subPath },
				});
				parentEl.addEventListener('click', () => {
					// 父任务只是「看一眼」，不占用分类的选中记忆。
					this.previewFromList(parent, 'task', { remember: false });
				});
			}
		}

		const tabsEl = this.listColEl.createDiv({
			cls: 'ioto-tasks-center__tabs ioto-tasks-center__task-links-tabs',
		});
		for (const option of this.categories) {
			const tabEl = tabsEl.createEl('button', {
				cls: 'ioto-tasks-center__tab ioto-tasks-center__task-links-tab',
				attr: { type: 'button', 'data-tab-key': option.key },
			});
			tabEl.createSpan({
				cls: 'ioto-tasks-center__tab-label',
				text: t(option.labelKey),
			});
			tabEl.createSpan({
				cls: 'ioto-tasks-center__tab-count',
				text: '0',
			});
			tabEl.addEventListener('click', () => {
				this.activeCategory = option.key;
				// 外链现在能进右栏预览，原先「切到 external 先 collapsePreview」的特例
				// 已经失去理由：切换分类与其它 tab 完全一致（预览留在右栏，
				// 与「输入 → 输出」切 tab 时预览不消失的既有语义同源）。
				this.updateTabs();
				this.renderList();
			});
			this.tabButtons.set(option.key, tabEl);
		}

		// 搜索行：输入框 + 4 个开关 + 重置。按钮只在这里创建一次，重绘只换列表，
		// 否则每次输入都会重建节点（tooltip 闪、焦点丢）。
		const searchRowEl = this.listColEl.createDiv({
			cls: 'ioto-tasks-center__task-links-search-row',
		});
		const searchEl = searchRowEl.createEl('input', {
			cls: 'ioto-tasks-center__task-links-search',
			attr: {
				type: 'search',
				placeholder: t('taskLinks.search.placeholder'),
				// 左栏只有 320px：AND 规则放 tooltip，不靠加长 placeholder。
				title: t('taskLinks.search.andHint'),
			},
		});
		this.searchInputEl = searchEl;
		searchEl.addEventListener('input', () => {
			this.applyQuery(searchEl.value);
		});
		// Enter / Shift+Enter 走「下一个 / 上一个匹配」：与列表条目的 Enter（打开）
		// 不冲突，因为只在预览已开时接管（[[Plan-20261028-221530]] §三 S3）。
		searchEl.addEventListener('keydown', (event) => {
			if (event.isComposing) {
				return; // IME 组字中的 Enter 是选词，不是跳转
			}
			if (event.key === 'ArrowDown') {
				// 与任务中心搜索框一致：↓ 从搜索框落进列表。只移焦点，
				// 不改选中、不开预览 → 用户不会「按一下就已经换了笔记」。
				event.preventDefault();
				this.focusActiveItem();
				return;
			}
			if (event.key !== 'Enter') {
				return;
			}
			if (this.previewStack.length === 0) {
				return; // 列表态不替用户选第一条
			}
			event.preventDefault();
			this.stepHit(event.shiftKey ? -1 : 1);
		});

		// 收窄点：开关藏进浮层之后，「仍看得见状态」的第二道提示（第一道 = 入口
		// 按下态）。只在有收窄时显示，`syncFilterIndicators` 一处写两处信号。
		this.narrowDotEl = searchRowEl.createSpan({
			cls: 'ioto-tasks-center__task-links-narrow-dot is-hidden',
			attr: { 'aria-hidden': 'true' },
		});

		this.filterButtonEl = searchRowEl.createEl('button', {
			cls: 'clickable-icon ioto-tasks-center__task-links-filter',
			attr: {
				type: 'button',
				'aria-label': t('taskLinks.filter.label'),
				'aria-expanded': 'false',
			},
		});
		// 与任务中心设置入口同图标（插件内已用 3 处）。
		setIcon(this.filterButtonEl, 'sliders-horizontal');
		this.filterButtonEl.addEventListener('mousedown', (event) => {
			event.preventDefault(); // 不抢走输入框焦点（与列表条目同一手法）
		});
		this.filterButtonEl.addEventListener('click', (event) => {
			event.preventDefault();
			this.toggleFilterPopover();
		});
		this.syncFilterIndicators();

		this.listEl = this.listColEl.createDiv({
			cls: 'ioto-tasks-center__task-links-list',
		});

		this.renderPreviewPane();

		this.updateTabs();
		this.renderList();
	}

	/** 预览列常驻 DOM（列表态整列 display:none），只换里面的内容。 */
	private renderPreviewPane(): void {
		if (!this.bodyEl) {
			return;
		}

		this.previewEl = this.bodyEl.createDiv({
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
			this.goBack();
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
				void this.switchToTask(top.entry.path);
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
				this.openEntry(top.entry, top.kind);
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

	/**
	 * 唯一的词表出口（[[Plan-20261029-230738]] §三 S3）：列表判空、预览染色、细条显隐
	 * 全部从这里取；`query` 原样交给 `filterTaskLinks`（分词在那一层做，单一入口）。
	 *
	 * 🔴 判空一律用「词数 > 0」而不是 `query !== ''`：只打空格时列表按空查询处理，
	 * 细条不该冒出来，否则会出现「有查询提示但一条命中都没有」。
	 */
	private searchTokens(): string[] {
		return tokenizeQuery(this.query);
	}

	/** **唯一**的选项取值来源：过滤与预览染色都从这里取，避免两套判据漂移。 */
	private searchOptions(): TaskLinksSearchOptions {
		return {
			scope: this.searchScope,
			caseSensitive: this.caseSensitive,
			wholeWord: this.wholeWord,
		};
	}

	/** 当前收窄状态的只读快照：浮层初值与 `sync` 都从这里取，避免两套判据。 */
	private filterState(): TaskLinksFilterState {
		return {
			scope: this.searchScope,
			caseSensitive: this.caseSensitive,
			wholeWord: this.wholeWord,
		};
	}

	/** 开关变更的唯一漏斗：刷指示器 + 走 `applyQuery`（tab 计数 / 列表 / 预览重扫一次到位）。 */
	private setSearchOptions(patch: SearchPatch): void {
		if (patch.searchScope !== undefined) {
			this.searchScope = patch.searchScope;
		}
		if (patch.caseSensitive !== undefined) {
			this.caseSensitive = patch.caseSensitive;
		}
		if (patch.wholeWord !== undefined) {
			this.wholeWord = patch.wholeWord;
		}
		this.syncFilterIndicators();
		this.applyQuery(this.query);
	}

	/**
	 * 收窄的两个可见信号（[[Plan-20261029-143027]] §4.6）：
	 * 入口按钮的按下态（复用实心 accent 规则）+ 输入框右侧的 accent 点。
	 * 只做其中一个都会重演「点了没状态」，所以两处都由这里一处写。
	 */
	private syncFilterIndicators(): void {
		const narrowed = this.narrowedLabels().length > 0;
		this.filterButtonEl?.setAttribute('aria-pressed', String(narrowed));
		this.filterButtonEl?.setAttribute(
			'aria-label',
			narrowed ? t('taskLinks.filter.active') : t('taskLinks.filter.label'),
		);
		this.filterButtonEl?.setAttribute(
			'aria-expanded',
			String(this.filterPopover?.isOpen() ?? false),
		);
		this.narrowDotEl?.toggleClass('is-hidden', !narrowed);
		this.filterPopover?.sync(this.filterState());
	}

	/** 「筛选」入口：开 / 关浮层。关的时候不自动回焦（用户可能是点外面关的）。 */
	private toggleFilterPopover(): void {
		if (this.filterPopover?.isOpen()) {
			this.filterPopover.close();
			return;
		}

		const containerEl = this.listColEl;
		const buttonEl = this.filterButtonEl;
		if (!containerEl || !buttonEl) {
			return;
		}

		// 传宿主元素自己的 document：弹窗可能开在 popout 窗口里（与本插件其它浮层同口径）。
		const popover =
			this.filterPopover ??
			new TaskLinksFilterPopover(this.contentEl.ownerDocument);
		popover.open({
			anchorEl: buttonEl,
			containerEl,
			beforeEl: this.listEl,
			state: this.filterState(),
			onPatch: (patch) => {
				// 浮层内点击不抢焦点，改完直接把光标还给输入框（可直接继续打字）。
				this.setSearchOptions({
					searchScope: patch.scope,
					caseSensitive: patch.caseSensitive,
					wholeWord: patch.wholeWord,
				});
				this.searchInputEl?.focus();
			},
			onReset: () => {
				// 只归位开关，不清词（清词 ≠ 重置条件）；收尾动作顺手收起浮层。
				this.setSearchOptions({
					searchScope: 'both',
					caseSensitive: false,
					wholeWord: false,
				});
				popover.close();
				this.searchInputEl?.focus();
			},
			onClose: () => {
				this.syncFilterIndicators();
			},
		});
		this.filterPopover = popover;
		this.syncFilterIndicators();
	}

	/** 当前「收窄项」文案，顺序：范围 → 大小写 → 全词（与归因展示顺序一致）。 */
	private narrowedLabels(): string[] {
		const labels: string[] = [];
		if (this.searchScope !== 'both') {
			labels.push(t(SCOPE_LABEL_KEYS[this.searchScope]));
		}
		if (this.caseSensitive) {
			labels.push(t('taskLinks.search.caseSensitive'));
		}
		if (this.wholeWord) {
			labels.push(t('taskLinks.search.wholeWord'));
		}
		return labels;
	}

	/** 归因提示里的维度名：与「已收窄」共用同一套文案 key。 */
	private relaxLabel(relax: TaskLinkRelaxation): string {
		if (relax === 'scope') {
			return t(
				SCOPE_LABEL_KEYS[this.searchScope === 'body' ? 'body' : 'title'],
			);
		}
		return t(
			relax === 'caseSensitive'
				? 'taskLinks.search.caseSensitive'
				: 'taskLinks.search.wholeWord',
		);
	}

	private applyQuery(value: string): void {
		this.query = value;
		if (this.searchInputEl && this.searchInputEl.value !== value) {
			this.searchInputEl.value = value;
		}
		this.updateTabs();
		this.renderList();
		// 预览已开时查询变化 = 就地重扫正文，并跳到新查询的第一处命中。
		this.refreshPreviewHits({ resetIndex: true, locate: true });
	}

	private updateTabs(): void {
		const snapshot = this.snapshot;
		if (!snapshot) {
			return;
		}

		this.filterResult = filterLinkSections(
			snapshot.sections,
			this.categories.map((option) => option.key),
			this.query,
			this.bodies,
			this.searchOptions(),
		);
		for (const option of this.categories) {
			const tabEl = this.tabButtons.get(option.key);
			if (!tabEl) {
				continue;
			}

			const count = this.filterResult.counts[option.key] ?? 0;
			const countEl = tabEl.querySelector(
				'.ioto-tasks-center__tab-count',
			);
			if (countEl) {
				countEl.textContent = String(count);
			}
			tabEl.toggleClass('is-empty', count === 0);
			tabEl.toggleClass('is-active', option.key === this.activeCategory);
		}
	}

	private renderList(): void {
		const listEl = this.listEl;
		const snapshot = this.snapshot;
		if (!listEl || !snapshot) {
			return;
		}

		listEl.empty();
		// 整表重建只发生在切 Tab / 搜词 / 首次渲染 / 切换任务，显式归零，
		// 不依赖清空后的隐式夹回；根目录缺失 / 空态早退分支也一并归零。
		listEl.scrollTop = 0;
		this.itemEls.clear();
		const category = this.activeCategory;
		const categoryOption = this.categories.find(
			(option) => option.key === category,
		);
		// 根目录不存在优先于另外两种空态：否则用户看到的是「暂无关联」，
		// 而真实原因是路径配错了（§3.6）。
		const missingRoot = snapshot.missingRoots[category];
		if (missingRoot) {
			listEl.createDiv({
				cls: 'ioto-tasks-center__task-links-empty',
				text: t(
					categoryOption?.missingKey ?? 'taskLinks.state.rootMissing',
					[missingRoot],
				),
			});
			return;
		}

		// 后台正文索引尚未完成且用户已在搜索：先给标题命中结果，并提示正文仍在索引。
		if (this.bodyIndexing && this.searchTokens().length > 0) {
			listEl.createDiv({
				cls: 'ioto-tasks-center__task-links-empty ioto-tasks-center__task-links-indexing',
				text: t('projectNotes.state.indexingBody'),
			});
		}

		const entries = this.filterResult?.sections[category] ?? [];
		if (entries.length === 0) {
			const tokens = this.searchTokens();
			listEl.createDiv({
				cls: 'ioto-tasks-center__task-links-empty',
				text:
					tokens.length > 0
						? t('taskLinks.emptySearch')
						: t(categoryOption?.emptyKey ?? 'taskLinks.emptySearch'),
			});
			// 归因只在 0 条 + 有词时算（非空态一次都不算，否则每次输入多跑 3 次过滤）。
			if (tokens.length > 0) {
				// 「规则说明」在「可操作建议」上方：多词 AND 是用户没搜到的最常见原因，
				// 先说清规则，再给「关掉某个收窄条件」的按钮。
				if (tokens.length >= 2) {
					listEl.createDiv({
						cls: 'ioto-tasks-center__task-links-empty-and',
						text: t('taskLinks.empty.andHint', [String(tokens.length)]),
					});
				}
				this.renderEmptyAttribution(listEl, category);
			}
			return;
		}

		// 整表重建由 applyItemSelectionState 写初始选中态；后续选中变化走 syncActiveItems() 就地同步。
		// 第二行显隐按**未过滤**的分类集判定（[[Plan-20261029-095917]] §一 不变量 2）：
		// 用 filterResult 会让用户一打字路径行就出现/消失。
		// 外部条目的第二行是「它在哪」的身份标识，不参与「整类只有一种取值就隐藏」的
		// 目录行规则（那条规则是给同名笔记消歧用的）→ 直接取快照拼好的 subtitle，
		// 也省掉一次对 URL 调 getLeafFolderName。
		const folderView =
			category === 'external'
				? null
				: buildTaskLinkFolderView(snapshot.sections[category] ?? []);
		const selectedPath = this.selectedByCategory.get(category) ?? null;
		// 罗文 tabindex 的锚点：有选中 = 选中条，无选中 = 第一条（列表仍可被 Tab 到达）。
		const rovingPath = selectedPath ?? entries[0]?.path ?? null;
		for (const entry of entries) {
			const itemEl = listEl.createEl('button', {
				cls: 'ioto-tasks-center__task-links-item',
				attr: { type: 'button', title: entry.subPath },
			});
			this.applyItemSelectionState(itemEl, entry.path, selectedPath, rovingPath);
			itemEl.createSpan({
				cls: 'ioto-tasks-center__task-links-item-title',
				text: entry.title,
			});
			// 只有外部条目恒有一行；其余分类仍是「叶子文件夹 + 整类不止一种取值」。
			const folder =
				entry.kind === 'external'
					? (entry.subtitle ?? '')
					: folderView?.show
						? (folderView.labels.get(entry.path) ?? '')
						: '';
			if (folder) {
				itemEl.createSpan({
					cls: 'ioto-tasks-center__task-links-item-path',
					text: folder,
				});
			}
			itemEl.addEventListener('click', (event) => {
				// 外链条目（§1.1 D1）：桌面端单击 = 右栏只读嵌页（不关窗）；
				// Cmd/Ctrl+单击、库内 file://、手机端 = 老行为（关窗 + 直接打开）。
				if (entry.kind === 'external') {
					if (!Keymap.isModEvent(event) && this.canPreviewExternal(entry)) {
						this.previewFromList(entry, 'external');
						return;
					}
					this.openEntry(entry, 'external');
					return;
				}
				if (Keymap.isModEvent(event)) {
					this.openEntry(entry, entry.kind);
					return;
				}
				this.previewFromList(entry, entry.kind);
			});
			itemEl.addEventListener('keydown', (event) => {
				if (event.isComposing) {
					return; // 输入法组字中的方向键归 IME
				}
				if (event.key === 'Enter') {
					// 挡掉按钮把 Enter 合成 click（那会走单选预览）。
					event.preventDefault();
					// Enter 与单击同义（§1.1 D6）：能嵌就嵌，否则照旧打开。
					if (this.canPreviewExternal(entry)) {
						this.previewFromList(entry, 'external');
						return;
					}
					this.openEntry(entry, entry.kind);
					return;
				}
				if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
					return;
				}
				if (event.shiftKey || event.altKey) {
					return; // 组合键交还系统/核心
				}
				event.preventDefault();
				event.stopPropagation();
				this.stepEntry(entries, entry, event);
			});
			this.itemEls.set(entry.path, itemEl);
		}
	}

	/**
	 * 选中态 / 罗文 tabindex 就地同步（对齐 ioto-dashboard `ChartBucketModal.syncActiveRows`）：
	 * 只改现有条目节点的类与属性，不重建 DOM → 列表 scrollTop 与按钮焦点原位保留。
	 */
	private syncActiveItems(): void {
		const selectedPath = this.selectedByCategory.get(this.activeCategory) ?? null;
		const firstPath = this.itemEls.keys().next().value ?? null;
		const rovingPath = selectedPath ?? firstPath;
		for (const [path, itemEl] of this.itemEls) {
			this.applyItemSelectionState(itemEl, path, selectedPath, rovingPath);
		}
	}

	/** 单条目的选中态 / 罗文 tabindex 写入：建表与就地同步共用同一判据，避免两套规则漂移。 */
	private applyItemSelectionState(
		itemEl: HTMLButtonElement,
		path: string,
		selectedPath: string | null,
		rovingPath: string | null,
	): void {
		const active = path === selectedPath;
		itemEl.toggleClass('is-active', active);
		if (active) {
			// 选中 ≠ 焦点：给屏幕阅读器补一声「当前项」。
			itemEl.setAttribute('aria-current', 'true');
		} else {
			itemEl.removeAttribute('aria-current');
		}
		itemEl.setAttribute('tabindex', path === rovingPath ? '0' : '-1');
	}

	/**
	 * ↑/↓ 的唯一入口。锚点 = 当前选中（尚无选中时 = 触发键的那条），
	 * 到边界夹住不循环（任务卡 ↑/↓ 同语义，见 render-card-keybind.ts）。
	 * 不复用 stepHitIndex：那是取模循环，语义不同。
	 */
	private stepEntry(
		entries: readonly TaskLinkEntry[],
		from: TaskLinkEntry,
		event: KeyboardEvent,
	): void {
		if (entries.length === 0) {
			return;
		}

		const selectedPath = this.selectedByCategory.get(this.activeCategory);
		const anchorPath = selectedPath ?? from.path;
		const anchor = entries.findIndex((entry) => entry.path === anchorPath);
		if (anchor < 0) {
			return; // 选中条已被过滤掉：不做猜测
		}

		const delta = event.key === 'ArrowDown' ? 1 : -1;
		const jump =
			(event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;
		// 尚无选中时不移动：先把焦点这条选中并预览，否则按下会跳过头一条。
		const step = selectedPath ? delta : 0;
		const nextIndex = jump
			? delta > 0
				? entries.length - 1
				: 0
			: Math.max(0, Math.min(entries.length - 1, anchor + step));
		const next = entries[nextIndex];
		if (!next) {
			return;
		}
		if (next.path === selectedPath) {
			return; // 边界：已在首/尾
		}
		// 网页帧开着时先收起（§1.1 D5）：方向键永远只做「浏览列表」、不发起任何请求；
		// 收掉才能保证「高亮的那条 == 正在看的那条」。`collapsePreview()` 就地清除高亮；
		// 随后选中分支同步新选中项并回焦 / 滚动。
		if (this.previewIsWeb) {
			this.collapsePreview();
		}
		// 外部条目只选中不加载：方向键顺手打开网页是本功能最贵的误操作。
		if (next.kind === 'external') {
			this.selectExternalEntry(next);
			return;
		}
		this.previewFromList(next, next.kind, { ensureVisible: true });
	}

	private focusAndRevealItem(path: string): void {
		const itemEl = this.itemEls.get(path);
		if (!itemEl) {
			return; // 被过滤 / 切 Tab 挡住：焦点交还给浏览器，不猜
		}
		itemEl.focus({ preventScroll: true });
		this.scrollItemIntoView(itemEl);
	}

	/**
	 * 手算 `listEl.scrollTop`：滚动只发生在列表上。
	 * 不用 `scrollIntoView`——它会连带滚 `.modal` 与整页，把分栏态锁好的窗框顶走
	 * （与 `scrollHitIntoView` 同一手法，只是容器换成列表）。
	 */
	private scrollItemIntoView(itemEl: HTMLElement): void {
		const listEl = this.listEl;
		if (!listEl) {
			return;
		}
		const listRect = listEl.getBoundingClientRect();
		const itemRect = itemEl.getBoundingClientRect();
		listEl.scrollTop = computeListScrollTop(
			listRect.top,
			listRect.bottom,
			listEl.scrollTop,
			itemRect.top,
			itemRect.bottom,
		);
	}

	/** 搜索框 `↓` 落进列表：只移焦点，不改选中、不开预览。 */
	private focusActiveItem(): void {
		const path = this.selectedByCategory.get(this.activeCategory);
		const itemEl =
			(path ? this.itemEls.get(path) : undefined) ??
			this.itemEls.values().next().value;
		itemEl?.focus();
	}

	/**
	 * 空态归因（[[Plan-20261029-083909]] §三 S3.3）：
	 * 「已收窄：A · B」+ 「关闭「A」后有 N 条结果」（可点即只放宽该维度）。
	 * 点击后走 `setSearchOptions` → `applyQuery` → 列表重建，按钮节点随之销毁，天然不残留。
	 */
	private renderEmptyAttribution(
		listEl: HTMLElement,
		category: LinkBrowserCategory,
	): void {
		const snapshot = this.snapshot;
		if (!snapshot) {
			return;
		}

		const narrowed = this.narrowedLabels();
		if (narrowed.length > 0) {
			listEl.createDiv({
				cls: 'ioto-tasks-center__task-links-empty-narrowed',
				text: t('taskLinks.empty.narrowed', [narrowed.join(' · ')]),
			});
		}

		const hints = findRelaxHintsForCategories(
			snapshot.sections,
			this.categories.map((option) => option.key),
			this.query,
			this.bodies,
			this.searchOptions(),
			category,
		);
		for (const hint of hints) {
			const label = this.relaxLabel(hint.relax);
			const btn = listEl.createEl('button', {
				cls: 'ioto-tasks-center__task-links-empty-relax',
				text: t('taskLinks.empty.relaxHint', [
					label,
					String(hint.count),
				]),
				attr: { type: 'button' },
			});
			btn.addEventListener('click', () => {
				this.setSearchOptions(relaxPatchOf(hint.relax));
				this.searchInputEl?.focus();
			});
		}
	}

	// ---------------------------------------------------------------
	// 预览
	// ---------------------------------------------------------------

	/** 列表条目 / 父级药丸 → 预览（栈重置为深度 1）。 */
	private previewFromList(
		entry: TaskLinkEntry,
		kind: TaskLinkEntryKind,
		options: { remember?: boolean; ensureVisible?: boolean } = {},
	): void {
		// 同一条外链再点一次不重建 guest：每次挂载都是新实例（元素离开 DOM 即销毁），
		// 重复点会把滚动位置重置，而选中态本来就已经是对的。
		const top = this.previewStack[this.previewStack.length - 1];
		if (kind === 'external' && this.previewIsWeb && top?.entry.path === entry.path) {
			return;
		}

		if (options.remember !== false) {
			this.selectedByCategory.set(this.activeCategory, entry.path);
			this.syncActiveItems();
			if (options.ensureVisible) {
				this.focusAndRevealItem(entry.path);
			}
		}

		this.previewStack = [{ entry, kind }];
		this.modalEl.addClass('is-split');
		this.renderPreview();
	}

	/**
	 * 这条外链能不能在这扇窗里看（§1.1 D1/D4）：
	 * - 所有 `file:` 都不进网页帧，交系统默认应用（[[Plan-20261111-204341]] 方案 A）；
	 *   库内文件仍先经 `targetPath` 分支走内部预览，不经过这里；
	 * - 手机 / 无 `webview` 标签的宿主一票否决（`canEmbedWeb`，判据取预览体自己的 document）。
	 */
	private canPreviewExternal(entry: TaskLinkEntry): boolean {
		const doc = this.previewBodyEl?.ownerDocument;
		return (
			entry.kind === 'external' &&
			!isLocalFileUrl(entry.path) &&
			Platform.isDesktopApp &&
			doc !== undefined &&
			canEmbedWeb(this.app, doc)
		);
	}

	/** 外部条目的「选中 = 高亮 + 焦点」，与 `previewFromList` 的 remember 段同构。 */
	private selectExternalEntry(entry: TaskLinkEntry): void {
		this.selectedByCategory.set(this.activeCategory, entry.path);
		this.syncActiveItems();
		this.focusAndRevealItem(entry.path);
	}

	/** 预览内双链 → 压栈（深度 +1），列表高亮不变。 */
	private pushPreview(entry: TaskLinkEntry, kind: TaskLinkEntryKind): void {
		this.previewStack.push({ entry, kind });
		this.modalEl.addClass('is-split');
		this.renderPreview();
	}

	/**
	 * `←` 一个按钮两段语义：深度 >1 退一层；深度 1 收起预览。
	 * 「收起」与 Esc 第二段同源 —— 预览只是窗内的一个状态。
	 */
	private goBack(): void {
		if (this.previewStack.length > 1) {
			this.previewStack.pop();
			this.renderPreview();
			return;
		}

		this.collapsePreview();
	}

	private collapsePreview(): void {
		this.previewStack = [];
		this.previewToken += 1;
		this.selectedByCategory.clear();
		this.modalEl.removeClass('is-split');
		this.disposePreviewComponent();
		this.previewBodyEl?.empty();
		this.clearPdfEmbedState(this.previewBodyEl);
		this.previewSourcePath = '';
		// 布尔原本就在这里归零；顺手把两个状态类也摘干净（预览体此时 `display:none`，
		// 摘类只为不让「上一轮是哪一类」漏到下一轮的第一帧）。
		this.setPreviewKind('none');
		// 命中集合随正文一起作废（细条按 previewStack 为空自动隐藏）。
		this.resetPreviewHits();
		// 就地清除高亮，列表滚动位置原位保留。
		this.syncActiveItems();
	}

	/**
	 * 打开任务选择器（[[卡片笔记-20261102-101357]] 交互 2）。
	 *
	 * 候选点击时现取：窗口可能开着很久，期间新建 / 删除的任务文件都该反映进来。
	 * 当前任务是「切换」的无效目标（`switchToTask` 里还有一道自指守卫），这里先滤掉。
	 */
	private openTaskPicker(): void {
		const listTargets = this.options.listSwitchTargets;
		if (!listTargets || this.switching || !this.isAlive()) {
			return;
		}

		const currentPath = this.snapshot?.taskPath;
		new TaskPickerModal(this.app, {
			files: listTargets().filter((file) => file.path !== currentPath),
			placeholder: t('taskLinks.switch.placeholder'),
			onChoose: (file) => {
				void this.switchToTask(file.path);
			},
			// 取消后把焦点还给图标（键盘用户不丢位置）。选中路径上核心是「先关窗、
			// 再回调」（§3.1），此刻还没开始切，回焦会先落一帧，随后 `switchToTask`
			// 重建整窗并把焦点交给搜索框 —— 被覆盖，无副作用。
			onClosed: () => {
				this.switchButtonEl?.focus();
			},
		}).open();
	}

	/**
	 * 就地换成另一个任务的窗口（[[Research-20261101-172607]] §4.2）。
	 *
	 * 🔴 先构建、后拆壳：构建失败要留着现在这个**可用**的窗口，只发一条 Notice；
	 * 先 `resetShell()` 再 await 只会得到「空壳 + 加载失败」。
	 */
	private async switchToTask(taskPath: string): Promise<void> {
		const build = this.options.buildSnapshot;
		if (!build || this.switching || !this.isAlive()) {
			return;
		}

		if (taskPath === this.snapshot?.taskPath) {
			return; // 自指：按钮本就不该出现在这种帧上，这里是第二道保险
		}

		this.switching = true;
		this.setSwitchingBusy(true);

		let next: LinkBrowserSnapshot | null = null;
		try {
			next = await build(taskPath);
		} catch (error) {
			console.error('[IOTO Task Center] 切换相关链接窗口失败', error);
		}

		if (!this.isAlive()) {
			return; // 关窗即弃（`onClose` 已把 switching 归位）
		}

		if (!next) {
			// 复用既有文案（三语都有），不为失败路径新增 key。
			new Notice(t('taskLinks.state.error'));
			this.setSwitchingBusy(false);
			this.switching = false;
			return;
		}

		// 正文预读放在拆壳之前：这段时间旧窗口仍然完全可用，且它不碰任何 shell 引用。
		const bodies = await this.readBodies(
			collectEntryPaths(next, this.categories),
		);
		if (!this.isAlive()) {
			return;
		}

		this.resetShell();
		this.snapshot = next;
		this.bodies = bodies;
		// 切换后的使用态一律回默认（= 重跑一遍开窗）：组合态最少，也避免
		// 「新任务在当前 tab 是空的」第一印象。
		this.query = '';
		this.searchScope = 'both';
		this.caseSensitive = false;
		this.wholeWord = false;
		this.activeCategory = this.initialCategory;
		this.modalEl.removeClass('is-split');
		this.switching = false;

		this.renderShell();
		// 整窗 DOM 全换 → 焦点掉到 body，Tab 会从窗口顶部重来：还给搜索框。
		this.searchInputEl?.focus();
	}

	/** 切换飞行中：标题图标与预览头按钮一起禁用（单飞位只挡逻辑，UI 也要看得见）。 */
	private setSwitchingBusy(busy: boolean): void {
		for (const buttonEl of [this.previewLinksEl, this.switchButtonEl]) {
			if (!buttonEl) {
				continue;
			}

			buttonEl.disabled = busy;
			if (busy) {
				buttonEl.setAttribute('aria-busy', 'true');
			} else {
				buttonEl.removeAttribute('aria-busy');
			}
		}
	}

	private renderPreview(): void {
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
		this.previewTitleEl?.setText(top.entry.title);
		// 与列表第二行同一口径（[[Plan-20261029-095917]] §3.2）；
		// 空串会留一条空白行，必须整个收掉。
		// 外部条目没有「叶子文件夹」：`getLeafFolderName('https://a/b')` 会算出 `a`，
		// 是纯噪音。网页帧没有地址栏（§1.1 D2），路径行就是地址栏 → 直接写完整 URL
		// （`.task-links-preview-path` 已有 ellipsis，撑不破头部）。
		const pathLine =
			top.kind === 'external'
				? top.entry.path
				: getLeafFolderName(top.entry.path);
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
			!isMarkdownPath(this.app, top.entry.path) ||
			isExcalidrawPreviewTarget(this.app, top.entry.path);
		this.previewOpenEl?.setText(
			t(asEmbed ? 'taskLinks.preview.openFile' : 'taskLinks.preview.openNote'),
		);

		// 非 md / 绘图：整件事交给核心 embedRegistry 与 Excalidraw 的 post processor，
		// 必须在 `cached` 判断之前分流，否则会先落「正在加载…」再落乱码。
		if (asEmbed) {
			this.paintEmbedPreview(top, component);
			return;
		}

		const cached = this.bodies.get(top.entry.path);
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
			void this.readBody(top.entry.path).then((raw) => {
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
			Boolean(this.options.buildSnapshot) &&
				top.kind === 'task' &&
				top.entry.path !== this.snapshot?.taskPath,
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

	/**
	 * 拆壳的唯一入口：就地切换与关窗共用（[[Plan-20261101-173650]] §4.3）。
	 *
	 * 只拆「窗内壳 + 会话态」，**不动** `snapshot` / `bodies` / `query` /
	 * `activeCategory` / 三项收窄：切换要先把新值装上再重绘，关窗由 `onClose` 收尾。
	 */
	private resetShell(): void {
		// 后台正文索引随旧壳一起作废，飞行结果不再回写。
		this.bodyIndexToken += 1;
		this.bodyIndexing = false;
		// 浮层是挂在左栏里的 DOM + document 监听：不先销毁就会跟着残留。
		this.filterPopover?.destroy();
		this.filterPopover = null;
		this.filterButtonEl = null;
		this.narrowDotEl = null;
		this.disposePreviewComponent();
		this.tabButtons.clear();
		this.itemEls.clear();
		this.selectedByCategory.clear();
		this.previewStack = [];
		// 清空之前先让飞行中的 paintPreviewBody 作废，否则 A 的正文会画进 B 的窗口。
		this.previewToken += 1;
		this.previewSourcePath = '';
		// 逻辑布尔与三类状态类一起归零（唯一写入口；此时 bodyEl 还在，摘得掉）。
		this.setPreviewKind('none');
		this.resetPreviewHits();
		this.listEl = null;
		this.searchInputEl = null;
		this.bodyEl = null;
		this.listColEl = null;
		this.previewEl = null;
		this.previewTitleEl = null;
		this.previewPathEl = null;
		this.previewBodyEl = null;
		this.previewOpenEl = null;
		this.previewLinksEl = null;
		this.switchButtonEl = null;
		// 🔴 只清引用、不清 `fullscreen` 布尔：`switchToTask()` 也走这里，
		// 而切换任务要保持满幅（否则类还在、状态说不在，下一次点按钮反而退不出）。
		this.fullscreenButtonEl = null;
		this.hitBarEl = null;
		this.hitCountEl = null;
		this.hitPrevEl = null;
		this.hitNextEl = null;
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
			this.app,
			stripFrontmatter(raw),
			bodyEl,
			this.previewSourcePath,
			component,
		);
		// 🔴 同步阶段立即染色：核心的基础 DOM 已经 append 完毕；塞进 `.then` 会等
		// 数学 / mermaid 后处理器，那时再切文本反而会踩坏渲染结果。
		this.refreshPreviewHits({ resetIndex: true, locate: true });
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

		const drawing = isExcalidrawPreviewTarget(this.app, frame.entry.path);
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
			this.app,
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

		const file = this.app.vault.getAbstractFileByPath(frame.entry.path);
		if (!(file instanceof TFile) || file.extension.toLowerCase() !== 'pdf') {
			return false;
		}

		// `embedRegistry` 不在公共 d.ts；与本插件 embedded-editor.ts 同一口径取内部 API。
		// 这里只声明用到的那一小块形状，避免把整个 app 退化成 any。
		const registry = (
			this.app as unknown as {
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
					app: this.app,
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
		if (!canEmbedWeb(this.app, bodyEl.ownerDocument)) {
			this.renderWebPreviewFallback('');
			return;
		}

		this.webPreview = mountWebPreview(this.app, bodyEl, frame.entry.path, {
			onFail: (description) => {
				// 最后一帧胜出：换页过快时旧 guest 的失败不该画在新帧上。
				if (token !== this.previewToken || !this.isAlive()) {
					return;
				}
				this.renderWebPreviewFallback(description);
			},
		});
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
	private refreshPreviewHits(options: {
		resetIndex: boolean;
		locate: boolean;
	}): void {
		const body = this.previewBodyEl;
		const tokens = this.searchTokens();
		// `previewIsEmbed` 一并拦：pdf 的文本层是真文本，扫进去会染色 pdf.js 自己的
		// DOM 并让细条挂出 `N/176`（[[Report-20261029-060022]] 验收 6）。
		// 「仅标题」同理：只按标题过滤时正文不存在语义上的命中，染色会自相矛盾。
		if (
			!body ||
			this.previewStack.length === 0 ||
			this.previewIsEmbed ||
			// 网页帧里没有可染色的 DOM 文本（guest 是独立进程，宿主 querySelector 摸不到）。
			this.previewIsWeb ||
			this.searchScope === 'title'
		) {
			this.resetPreviewHits();
			return;
		}

		// 多词一起染色：区间在共享层合并，所以同一段文字只会被包一次。
		applySearchHighlight(body, tokens, TASK_LINKS_HIT_CLASS, this.searchOptions());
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
			this.searchScope !== 'title' &&
			this.searchTokens().length > 0;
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
	private stepHit(delta: number): void {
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
					? this.options.resolvePreviewLink?.(linktext, from)
					: null;
				if (!resolved) {
					// 解析不到（多为尚未创建的新笔记）→ 不动作，也不会误开标签页。
					return;
				}
				const entry = this.toEntry(resolved.path, resolved.kind);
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
				this.options.openExternalLink?.(href);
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
				this.openEntry(top.entry, top.kind);
			},
			{ capture: true },
		);
	}

	/** 解析结果 → 条目：优先复用快照里现成的一条（标题口径一致），否则就地造。 */
	private toEntry(
		path: string,
		kind: TaskLinkEntryKind,
	): TaskLinkEntry | null {
		// 只服务「预览内双链」：外部条目不是 vault 文件，从这里造条目一定是调用方搞错了。
		if (kind === 'external') {
			return null;
		}

		const snapshot = this.snapshot;
		if (!snapshot) {
			return null;
		}

		for (const parent of snapshot.parents) {
			if (parent.path === path) {
				return parent;
			}
		}
		for (const option of this.categories) {
			for (const entry of snapshot.sections[option.key] ?? []) {
				if (entry.path === path) {
					return entry;
				}
			}
		}

		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			return null;
		}
		return {
			path: file.path,
			title: file.basename,
			subPath: file.path.replace(/\.md$/i, ''),
			kind,
		};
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
	private resolveCurrentHitLine(entryPath: string): number | undefined {
		if (
			this.previewIsEmbed ||
			this.searchScope === 'title' ||
			this.hitIndex < 0 ||
			this.hitEls.length === 0 ||
			entryPath !== this.previewSourcePath
		) {
			return undefined;
		}

		const raw = this.bodies.get(this.previewSourcePath);
		if (raw === undefined) {
			return undefined;
		}

		const tokens = this.searchTokens();
		if (tokens.length === 0) {
			return undefined;
		}

		const { caseSensitive, wholeWord } = this.searchOptions();
		return (
			resolveHitLine({
				raw,
				tokens,
				hitIndex: this.hitIndex,
				options: { caseSensitive, wholeWord },
			}) ?? undefined
		);
	}

	/**
	 * 先关窗再打开：Modal 是浮层，不关就会把刚点开的笔记挡在背后。
	 *
	 * 🔴 行号必须**在 `close()` 之前**算好——`onClose` 会清空 `bodies`/`hitIndex`，
	 * 顺序反了永远拿到 `null`（普通打开）。
	 */
	private openEntry(entry: TaskLinkEntry, kind: TaskLinkEntryKind): void {
		// 外部条目没有行号、没有预览栈：路由交给入口层（库内文件 / Web viewer / 系统浏览器）。
		// 必须在 `resolveCurrentHitLine` 之前分叉——那个函数按 `previewSourcePath` 判等，
		// 对外部链接恒 undefined，但先算一次纯属误导读者。
		if (kind === 'external') {
			this.close();
			this.options.onOpenEntry(entry, 'external');
			return;
		}

		const line = this.resolveCurrentHitLine(entry.path);
		this.close();
		this.options.onOpenEntry(entry, kind, line);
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

/** 单个收窄维度的「归默认」补丁（空态归因的放宽按钮用）。 */
function relaxPatchOf(relax: TaskLinkRelaxation): SearchPatch {
	if (relax === 'scope') {
		return { searchScope: 'both' };
	}
	if (relax === 'caseSensitive') {
		return { caseSensitive: false };
	}
	return { wholeWord: false };
}

function collectEntryPaths(
	snapshot: LinkBrowserSnapshot,
	categories: readonly LinkBrowserCategoryOption[],
): string[] {
	const paths = snapshot.parents.map((entry) => entry.path);
	for (const option of categories) {
		for (const entry of snapshot.sections[option.key] ?? []) {
			// 外链的 `path` 是 URL：`getAbstractFileByPath` 恒 null，读正文纯属空转。
			if (entry.kind === 'external') {
				continue;
			}
			paths.push(entry.path);
		}
	}
	return paths;
}
