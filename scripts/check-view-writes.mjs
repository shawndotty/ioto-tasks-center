#!/usr/bin/env node
/**
 * 写操作门禁（[[Plan-20261009-155708]] 阶段 C / [[Discuss-20261009-154708]] §五.C）。
 *
 * 冻结 `src/views/ioto-task/**` 里对视图状态 `view.<field>` 的**直接赋值类写操作**，
 * 拦下「新增未登记直写」，把「状态访问纪律」（见 AGENTS.md「View state access discipline」）
 * 从约定升级为可检测门禁。
 *
 * - 只匹配**赋值类**写：`=` / `+=` / `-=` / `||=` / `&&=` / `??=` / `++` / `--`。
 *   `view.method()` 是 CallExpression，天然不会被匹配（绕开「被 delegate 方法误报」）。
 * - 白名单 ratchet：基线取自改造落地时的现状（67 处），出现**未登记**的 `(file, field)`
 *   即 `exit 1`。收敛写点后应同步删除对应白名单项（下方会提示「已失效项」）。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const TARGET_DIR = join(HERE, '..', 'src', 'views', 'ioto-task');

/** 赋值类写：`view.<field>` 后紧跟赋值/自增运算符（`=` 排除 `==`）。 */
const WRITE_RE =
	/\bview\.([A-Za-z_]\w*)\s*(?:=(?!=)|\+=|-=|\|\|=|&&=|\?\?=|\+\+|--)/g;

/**
 * 白名单基线：`<file> :: <field>`。取自 2026-10-09 阶段 B 落地后的现状。
 * 只在「新增写点」时报红；删除写点后请顺手删掉这里对应行。
 */
const WHITELIST = new Set([
	'task-view-command-readiness.ts :: commandReadinessTimer',
	'task-view-continuation-edit.ts :: autosaveRunning',
	'task-view-continuation-edit.ts :: continuationDraftContainerEl',
	'task-view-continuation-edit.ts :: continuationEndLine',
	'task-view-continuation-edit.ts :: continuationHandle',
	'task-view-continuation-edit.ts :: continuationHostEl',
	'task-view-continuation-edit.ts :: continuationIsNew',
	'task-view-continuation-edit.ts :: continuationLine',
	'task-view-continuation-edit.ts :: continuationOriginalLines',
	'task-view-continuation-edit.ts :: continuationStartLine',
	'task-view-continuation-edit.ts :: externalWritebackBlurred',
	'task-view-continuation-edit.ts :: externalWritebackDirty',
	'task-view-continuation-edit.ts :: selectedLine',
	// 三个行号字段的**唯一清零点**（[[Plan-20261010-070400]] C2/C3/C4）：
	// 原散落在 clear / onunload / runLineAction 三处的手写赋值收口到这里，
	// 加第四种编辑器只改这一处，不再新增写点。
	'task-view-editing-state.ts :: continuationLine',
	'task-view-editing-state.ts :: editingLine',
	'task-view-editing-state.ts :: sectionEditLine',
	// Section 标题就地编辑（[[Plan-20261019-122509]] §2.4）：新模块是这条链路的
	// 唯一状态迁移点（四个会话字段 + 选中态 / 折叠键迁移）。
	'task-view-editing-state.ts :: sectionTitleEditLine',
	'task-view-editor-handlers.ts :: data',
	'task-view-editor-handlers.ts :: editingOriginalLine',
	'task-view-editor-handlers.ts :: lastLoadedText',
	'task-view-editor-handlers.ts :: listTransitionCleanup',
	'task-view-editor-handlers.ts :: selectedLine',
	'task-view-export-image.ts :: isExporting',
	'task-view-external-writeback.ts :: externalWritebackActive',
	'task-view-external-writeback.ts :: externalWritebackBlurred',
	'task-view-external-writeback.ts :: externalWritebackDirty',
	'task-view-filters.ts :: data',
	'task-view-filters.ts :: filters',
	'task-view-filters.ts :: lastLoadedText',
	'task-view-filters.ts :: selectedLine',
	'task-view-inline-edit.ts :: autosaveRunning',
	'task-view-inline-edit.ts :: editingHandle',
	'task-view-inline-edit.ts :: editingLine',
	'task-view-inline-edit.ts :: editingOriginalLine',
	'task-view-inline-edit.ts :: externalWritebackBlurred',
	'task-view-inline-edit.ts :: externalWritebackDirty',
	'task-view-inline-edit.ts :: pendingCommit',
	'task-view-item-control-host.ts :: editingOriginalLine',
	'task-view-render.ts :: data',
	'task-view-render.ts :: isRendering',
	'task-view-render.ts :: lastLoadedText',
	'task-view-render.ts :: listTransitionCleanup',
	'task-view-render.ts :: listTransitionToken',
	'task-view-render.ts :: selectedLine',
	'task-view-search.ts :: searchDebounce',
	'task-view-search.ts :: searchQuery',
	'task-view-search.ts :: selectedLine',
	// Alt+↑↓ 任务互换（swapSelectedTask）：selectedLine 跟随被移动任务块迁移，
	// 与 section-drag 同性质的行号重映射状态迁移点。
	'task-view-task-commands.ts :: selectedLine',
	// 行块移动（Section 拖拽 / 任务卡片拖拽 / 任务互换等）提交后的统一行号重映射
	// 迁移点（[[Plan task-view-section-drag-reorder]] / card-drag-reorder）：
	// 区间原子重写后，selectedLine 按 mapLine 迁移 / 清空。所有拖拽模块共享，写点
	// 收口于此。折叠键已不含行号（[[Plan-20261023-062616]]），故不再在此迁移。
	'task-view-tracked-lines.ts :: selectedLine',
	// Section 编辑器（[[Plan-20261010-080827]] 批次 1）：与续行模块同口径的状态迁移点，
	// 会话快照字段（start/end/originalLines/handle/hostEl）与编辑行号都在本模块维护。
	'task-view-section-edit.ts :: autosaveRunning',
	'task-view-section-edit.ts :: externalWritebackBlurred',
	'task-view-section-edit.ts :: externalWritebackDirty',
	'task-view-section-edit.ts :: sectionEditEndLine',
	'task-view-section-edit.ts :: sectionEditHandle',
	'task-view-section-edit.ts :: sectionEditHostEl',
	'task-view-section-edit.ts :: sectionEditLine',
	'task-view-section-edit.ts :: sectionEditOriginalLines',
	'task-view-section-edit.ts :: sectionEditStartLine',
	'task-view-section-edit.ts :: selectedLine',
	// Section 标题编辑器（[[Plan-20261019-122509]] §2.4）：会话快照四字段、选中态
	// 清空、改名后折叠键迁移都在新模块内，与 section-edit 同性质的迁移点。
	'task-view-section-title-edit.ts :: sectionTitleEditLine',
	'task-view-section-title-edit.ts :: sectionTitleEditOriginalLine',
	'task-view-section-title-edit.ts :: sectionTitleEditHandle',
	'task-view-section-title-edit.ts :: sectionTitleEditSectionEl',
	'task-view-section-title-edit.ts :: selectedLine',
	// 「只看本节」（[[Research-20261019-131228]] §4.2）：节聚焦的唯一状态迁移点。
	// 三个瞬态字段（聚焦锚点 / 进入前滚动位置 / 进入前选中行）只在本模块读写；
	// `selectedLine` 仅在「选中卡在聚焦节外 → 清空可见选中」时写。
	'task-view-section-zoom.ts :: sectionZoomLine',
	'task-view-section-zoom.ts :: sectionZoomScrollTop',
	'task-view-section-zoom.ts :: sectionZoomPrevSelectedLine',
	// 外部写盘保留聚焦态的一次性标记（[[Research-20270101-222155]] 方案 A）：
	// 唯一读写点在本模块，与三个 `sectionZoom*` 字段同理由。
	'task-view-section-zoom.ts :: pendingExternalSectionZoomPreserve',
	'task-view-section-zoom.ts :: selectedLine',
	// 外部写盘后选中新任务的一次性标记与选中回填（[[Research-20270101-224118]] 方案 A）：
	// 唯一读写点在本模块，与「只看本节」标记同理由。
	'task-view-external-selection.ts :: pendingExternalTaskSelection',
	'task-view-external-selection.ts :: selectedLine',
	'task-view-selection.ts :: editingLine',
	'task-view-selection.ts :: editingOriginalLine',
	'task-view-selection.ts :: pendingDeleteEl',
	'task-view-selection.ts :: pendingDeleteLine',
	'task-view-selection.ts :: selectedLine',
	'task-view-toolbar.ts :: addTaskEl',
	'task-view-toolbar.ts :: bodyEl',
	'task-view-toolbar.ts :: deleteTaskEl',
	'task-view-toolbar.ts :: runTaskEl',
	'task-view-toolbar.ts :: searchBarEl',
	'task-view-toolbar.ts :: searchInputEl',
	'task-view-toolbar.ts :: searchNextEl',
	'task-view-toolbar.ts :: searchPrevEl',
	'task-view-toolbar.ts :: searchToggleEl',
	'task-view-toolbar.ts :: togglePendingEl',
	'task-view-toolbar.ts :: toggleRecentEl',
	'task-view-toolbar.ts :: toggleTaskBlocksEl',
	'task-view-toolbar.ts :: toolbarEl',
	'task-view-zoom.ts :: editingLine',
	'task-view-zoom.ts :: editingOriginalLine',
	'task-view-zoom.ts :: zoomLine',
	// 拖拽收尸入口登记点（[[Plan-20261017-143229]] §2.2）：beginDrag 时把 resetGesture
	// 挂到视图上、resetGesture 末尾自清；与本文件「行号迁移」同性质的迁移点。
	'task-view-card-drag.ts :: cancelActiveDrag',
	// 下列三条是**既有**的合法状态同步点，落地 V278 跨文件搬运时才发现一直没登记
	// （门禁在改造当时就是红的）：
	// - `reloadFilters` 每次重绘从 frontmatter 重算主任务区标记（属性驱动，必须回写）；
	// - 「设为主任务区 / 取消」整篇重写 frontmatter 后的 data / lastLoadedText 红线同步。
	'task-view-filters.ts :: primarySectionLine',
	'task-view-task-commands.ts :: data',
	'task-view-task-commands.ts :: lastLoadedText',
	// 跨任务文件搬运（[[Plan-20261031-205655]] §三.3）：源块搬走后源视图的选中态
	// 必须清空，目标视图要选中新块 —— 两处都在本模块内，是本通路唯一的写点。
	'task-view-cross-file-move.ts :: selectedLine',
	// 多选（[[Plan-20261101-054951]] §四.1）：`selectedLine` 的**合法迁移点**——
	// ⌘/Ctrl 点选与空白框选都会换锚点，三字段（锚点 / 成员集合 / 集合归属锚点）
	// 只在本模块写；与 `task-view-cross-file-move.ts` 的登记同性质。
	'task-view-multi-selection.ts :: selectedLine',
	'task-view-multi-selection.ts :: multiLines',
	'task-view-multi-selection.ts :: multiAnchor',
	// 空白处右键的笔记级属性写（[[Plan-20261103-103716]] §四.C3）：整篇 frontmatter
	// 改写后的 data / lastLoadedText 红线同步，与 task-view-task-commands.ts 的
	// togglePrimarySection 同性质，是本通路唯一的写点。
	'task-view-note-actions.ts :: data',
	'task-view-note-actions.ts :: lastLoadedText',
	'task-view-section-drag.ts :: cancelActiveDrag',
]);

/** 采集当前所有 `(file :: field)` 写点。 */
function collectWrites() {
	const found = new Set();
	for (const file of readdirSync(TARGET_DIR)) {
		if (!file.endsWith('.ts')) {
			continue;
		}
		const src = readFileSync(join(TARGET_DIR, file), 'utf8');
		let m;
		WRITE_RE.lastIndex = 0;
		while ((m = WRITE_RE.exec(src)) !== null) {
			found.add(`${file} :: ${m[1]}`);
		}
	}
	return found;
}

const found = collectWrites();
const unexpected = [...found].filter((k) => !WHITELIST.has(k)).sort();
const stale = [...WHITELIST].filter((k) => !found.has(k)).sort();

if (stale.length > 0) {
	console.warn(
		`提示：白名单有 ${stale.length} 项已失效（写点已移除），可顺手删除：`,
	);
	for (const k of stale) {
		console.warn(`  - ${k}`);
	}
}

if (unexpected.length > 0) {
	console.error(
		`\n✘ 发现 ${unexpected.length} 处未登记的 view 状态直写（应在少数「状态迁移点」内，或提为 barrel 薄委托方法）：`,
	);
	for (const k of unexpected) {
		console.error(`  - ${k}`);
	}
	console.error(
		`\n若确属合理写点，请将对应 (file, field) 加入 scripts/check-view-writes.mjs 的 WHITELIST（并说明理由）。`,
	);
	process.exit(1);
}

console.log(
	`✔ view 写操作门禁通过（${found.size} 处已登记写点，0 处未登记）`,
);
