import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 外部写盘保留「只看本节」一次性标记（[[Research-20270101-222155]] 方案 A /
// [[Plan-20270101-222555]] S5.2）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const { t } = await jiti.import('../src/lang/helpter.ts');
const {
	applyTaskInsertion,
	computeTaskBlockInsertion,
} = await jiti.import('../src/tasks-center/task-insertion.ts');
const { armOpenTaskViewsForExternalSectionZoom } = await jiti.import(
	'../src/tasks-center/external-section-zoom-preserve.ts',
);
const {
	runCreateTaskFromLinkedText,
	runInsertEntryTemplateFromLinkedText,
} = await jiti.import('../src/tasks-center/linked-task-actions.ts');
const { parseSections } = await jiti.import(
	'../src/tasks-center/note-structure.ts',
);

const PATH = '3-任务/项目/任务-甲.md';
const TASK_SECTION_TITLE = t('view.iotoTaskView.tasksSectionTitle');
const OPTIONS = { tasksSectionTitle: TASK_SECTION_TITLE };
const NEW_TASK = '- [ ] 新任务';

const NO_MARK_CONTENT = [
	'# 目标',
	'目标内容',
	'',
	'# 任务',
	'',
	'- [ ] 甲',
	'- [ ] 乙',
	'',
	'# 复盘',
	'复盘内容',
].join('\n');

function sectionStartLine(content, title) {
	const section = parseSections(content).find((item) => item.title === title);
	assert.ok(section, `未找到节：${title}`);
	return section.startLine;
}

function makeView({
	path = PATH,
	data,
	sectionZoomLine = null,
	withSetter = true,
	calls,
	label = 'view',
} = {}) {
	const view = {
		getViewType: () => 'IOTOTask',
		file: { path },
		data,
		sectionZoomLine,
	};
	if (withSetter) {
		view.setExternalSectionZoomPreserve = function (target) {
			calls.push({ label, view: this, target });
		};
	}
	return view;
}

function leafFor(view) {
	return {
		parent: null,
		view,
		getViewState: () => ({
			type: 'IOTOTask',
			state: view?.file?.path ? { file: view.file.path } : {},
		}),
	};
}

function makeApp({ leaves = [], extraLeaves = [] } = {}) {
	return {
		workspace: {
			iterateAllLeaves: (cb) => {
				for (const leaf of leaves) {
					cb(leaf);
				}
			},
		},
		extraWorkspaces: extraLeaves.map((leavesOfWorkspace) => ({
			iterateAllLeaves: (cb) => {
				for (const leaf of leavesOfWorkspace) {
					cb(leaf);
				}
			},
		})),
	};
}

function planFor(content) {
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	const nextContent = applyTaskInsertion(content, plan);
	return { plan, nextContent };
}

test('节内命中：聚焦任务节 + 视图 data 与写盘基准一致 → 收到 { path, expectedData }', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	assert.equal(plan.kind, 'last-task');
	const calls = [];
	const view = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
	});
	const app = makeApp({ leaves: [leafFor(view)] });

	armOpenTaskViewsForExternalSectionZoom(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});

	assert.equal(calls.length, 1);
	assert.equal(calls[0].view, view);
	assert.deepEqual(calls[0].target, { path: PATH, expectedData: nextContent });
});

test('节外 / 文末新建节：聚焦复盘或末节 → 显式收到 null', () => {
	const calls = [];
	const reviewView = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '复盘'),
		calls,
		label: 'review',
	});
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const app = makeApp({ leaves: [leafFor(reviewView)] });
	armOpenTaskViewsForExternalSectionZoom(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0].target, null);

	const newSectionContent = '# 目标\n内容';
	const newPlan = planFor(newSectionContent);
	assert.equal(newPlan.plan.kind, 'new-section');
	const lastCalls = [];
	const lastSectionView = makeView({
		data: newSectionContent,
		sectionZoomLine: sectionStartLine(newSectionContent, '目标'),
		calls: lastCalls,
	});
	const app2 = makeApp({ leaves: [leafFor(lastSectionView)] });
	armOpenTaskViewsForExternalSectionZoom(app2, {
		path: PATH,
		preWriteContent: newSectionContent,
		nextContent: newPlan.nextContent,
		plan: newPlan.plan,
	});
	assert.equal(lastCalls.length, 1);
	assert.equal(lastCalls[0].target, null);
});

test('未聚焦（sectionZoomLine = null）→ 收到 null', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const calls = [];
	const view = makeView({ data: NO_MARK_CONTENT, calls });
	const app = makeApp({ leaves: [leafFor(view)] });
	armOpenTaskViewsForExternalSectionZoom(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0].target, null);
});

test('视图 data 与 preWriteContent 不一致 → 保守判假收到 null', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const calls = [];
	const view = makeView({
		data: `${NO_MARK_CONTENT}\n额外一行`,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
	});
	const app = makeApp({ leaves: [leafFor(view)] });
	armOpenTaskViewsForExternalSectionZoom(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0].target, null);
});

test('多视图独立：一聚焦任务节一聚焦复盘节分别收到标记与 null；popout 视图同样命中', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const calls = [];
	const focused = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
		label: 'focused',
	});
	const other = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '复盘'),
		calls,
		label: 'review',
	});
	const popout = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
		label: 'popout',
	});
	const app = makeApp({
		leaves: [leafFor(focused), leafFor(other)],
		extraLeaves: [[leafFor(popout)]],
	});

	armOpenTaskViewsForExternalSectionZoom(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
		extraWorkspaces: app.extraWorkspaces,
	});

	assert.equal(calls.length, 3);
	const byLabel = new Map(calls.map((item) => [item.label, item]));
	assert.deepEqual(byLabel.get('focused').target, {
		path: PATH,
		expectedData: nextContent,
	});
	assert.equal(byLabel.get('review').target, null);
	assert.deepEqual(byLabel.get('popout').target, {
		path: PATH,
		expectedData: nextContent,
	});
});

test('非任务视图 / 其它文件视图 / 无 setter 方法的老形状视图 → 不被调用且不抛错', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const calls = [];
	const oldShape = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
		withSetter: false,
	});
	const otherFile = makeView({
		path: '3-任务/项目/任务-乙.md',
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
		label: 'other',
	});
	const markdownLeaf = {
		parent: null,
		view: {
			getViewType: () => 'markdown',
			file: { path: PATH },
		},
		getViewState: () => ({ type: 'markdown', state: { file: PATH } }),
	};
	const app = makeApp({
		leaves: [leafFor(oldShape), leafFor(otherFile), markdownLeaf],
	});

	armOpenTaskViewsForExternalSectionZoom(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});

	assert.equal(calls.length, 0);
});

function makeWriteApp({ content, views, extraViews = [] }) {
	let current = content;
	const events = [];
	const extraWorkspaces = extraViews.length
		? [
				{
					iterateAllLeaves: (cb) => {
						for (const leaf of extraViews) {
							cb(leaf);
						}
					},
				},
			]
		: [];
	const app = {
		vault: {
			configDir: '',
			async read() {
				return current;
			},
			async cachedRead() {
				return current;
			},
			async process(_file, fn) {
				events.push('process-start');
				const before = current;
				const after = fn(before);
				// 回调返回瞬间（process 尚未 resolve）标记必须已就位。
				events.push('callback-returned');
				current = after;
				events.push('process-end');
				return after;
			},
			getAbstractFileByPath: () => null,
		},
		workspace: {
			iterateAllLeaves: (cb) => {
				for (const leaf of views) {
					cb(leaf);
				}
			},
		},
		metadataCache: {
			getFileCache: () => ({ frontmatterLinks: [] }),
			getFirstLinkpathDest: () => null,
			fileToLinktext: (candidate) => candidate?.basename ?? '',
		},
		commands: { commands: {}, executeCommandById: () => false },
		hotkeyManager: { customKeys: {} },
		extraWorkspaces,
	};
	return {
		app,
		events,
		getContent: () => current,
	};
}

test('端到端（共享内核）：runCreateTaskFromLinkedText 在 vault.process 回调内就位标记且 expectedData 等于写入后内容', async () => {
	const calls = [];
	const view = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
	});
	const { app, getContent } = makeWriteApp({
		content: NO_MARK_CONTENT,
		views: [leafFor(view)],
	});
	const targetFile = new TFile(PATH);

	await runCreateTaskFromLinkedText(app, targetFile, '新任务');

	assert.equal(calls.length, 1);
	assert.deepEqual(calls[0].target, {
		path: PATH,
		expectedData: getContent(),
	});
	assert.match(getContent(), /- \[ \] 新任务/);
});

test('端到端（共享内核）：runInsertEntryTemplateFromLinkedText 命中任务节保持，extraWorkspaces 里的 popout 视图也生效', async () => {
	const calls = [];
	const popView = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
		label: 'popout',
	});
	const { app, getContent } = makeWriteApp({
		content: NO_MARK_CONTENT,
		views: [],
		extraViews: [leafFor(popView)],
	});
	const targetFile = new TFile(PATH);

	await runInsertEntryTemplateFromLinkedText(
		app,
		targetFile,
		'条目主题',
		{
			enabled: true,
			templates: [
				{
					id: 'tpl',
					name: '模板',
					content: '- [ ] {{title}}',
					projects: [],
				},
			],
		},
		{ extraWorkspaces: app.extraWorkspaces },
	);

	assert.equal(calls.length, 1);
	assert.equal(calls[0].view, popView);
	assert.deepEqual(calls[0].target, {
		path: PATH,
		expectedData: getContent(),
	});
	assert.match(getContent(), /- \[ \] 条目主题/);
});
