import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 外部写盘后选中新任务一次性标记（[[Research-20270101-224118]] 方案 A /
// [[Plan-20270101-224549]] S7.1）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const {
	applyTaskInsertion,
	computeTaskBlockInsertion,
} = await jiti.import('../src/tasks-center/task-insertion.ts');
const { armOpenTaskViewsForExternalTaskSelection } = await jiti.import(
	'../src/tasks-center/external-task-selection.ts',
);
const {
	runCreateTaskFromLinkedText,
	runInsertEntryTemplateFromLinkedText,
} = await jiti.import('../src/tasks-center/linked-task-actions.ts');
const { parseSections } = await jiti.import(
	'../src/tasks-center/note-structure.ts',
);
const { quoteYamlString } = await jiti.import(
	'../src/tasks-center/frontmatter-properties.ts',
);
const { PRIMARY_SECTION_PROPERTY } = await jiti.import(
	'../src/tasks-center/primary-section.ts',
);

const PATH = '3-任务/项目/任务-甲.md';
const OPTIONS = { tasksSectionTitle: '任务' };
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

function withPrimaryMark(title, body) {
	return `---\n${PRIMARY_SECTION_PROPERTY}: ${quoteYamlString(title)}\n---\n${body}`;
}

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
	withZoomSetter = false,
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
		view.setExternalTaskSelection = function (target) {
			calls.push({ label, view: this, target });
		};
	}
	if (withZoomSetter) {
		view.setExternalSectionZoomPreserve = function (target) {
			calls.push({ label, view: this, target, kind: 'zoom' });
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

test('基准命中：视图 data === preWriteContent → 收到 { path, expectedData, line } 且 line 指向新任务行', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	assert.equal(plan.kind, 'last-task');
	const calls = [];
	const view = makeView({ data: NO_MARK_CONTENT, calls });
	const app = makeApp({ leaves: [leafFor(view)] });

	armOpenTaskViewsForExternalTaskSelection(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});

	assert.equal(calls.length, 1);
	assert.equal(calls[0].view, view);
	assert.deepEqual(calls[0].target, {
		path: PATH,
		expectedData: nextContent,
		line: plan.newStartLine,
	});
	assert.match(nextContent.split('\n')[plan.newStartLine], /^- \[ \] /);
});

test('plan 各落点分支的 newStartLine 都能被传递', () => {
	const cases = [
		{
			name: 'primary-ok',
			content: withPrimaryMark(
				'任务',
				'# 笔记\n\n## 任务\n- [ ] 已有\n\n## 其他\n正文\n',
			),
		},
		{ name: 'last-task', content: NO_MARK_CONTENT },
		{ name: 'tasks-section', content: '# 任务\n正文' },
		{ name: 'new-section', content: '# 目标\n目标内容' },
	];
	for (const item of cases) {
		const { plan, nextContent } = planFor(item.content);
		assert.equal(plan.kind, item.name, `落点分支不符：${item.name}`);
		const calls = [];
		const view = makeView({ data: item.content, calls });
		const app = makeApp({ leaves: [leafFor(view)] });
		armOpenTaskViewsForExternalTaskSelection(app, {
			path: PATH,
			preWriteContent: item.content,
			nextContent,
			plan,
		});
		assert.equal(calls.length, 1, `未调用：${item.name}`);
		assert.equal(calls[0].target.line, plan.newStartLine, item.name);
		assert.equal(
			nextContent.split('\n')[plan.newStartLine],
			NEW_TASK,
			item.name,
		);
	}
});

test('视图 data 与 preWriteContent 不一致 → 收到 null（显式清标记）', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const calls = [];
	const view = makeView({
		data: `${NO_MARK_CONTENT}\n额外一行`,
		calls,
	});
	const app = makeApp({ leaves: [leafFor(view)] });
	armOpenTaskViewsForExternalTaskSelection(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0].target, null);
});

test('多视图独立 + popout：各自收到标记；非任务视图 / 其它文件视图 / 无 setter 老形状视图不被调用', () => {
	const { plan, nextContent } = planFor(NO_MARK_CONTENT);
	const calls = [];
	const main1 = makeView({ data: NO_MARK_CONTENT, calls, label: 'main1' });
	const main2 = makeView({ data: NO_MARK_CONTENT, calls, label: 'main2' });
	const popout = makeView({ data: NO_MARK_CONTENT, calls, label: 'popout' });
	const oldShape = makeView({
		data: NO_MARK_CONTENT,
		calls,
		label: 'old',
		withSetter: false,
	});
	const otherFile = makeView({
		path: '3-任务/项目/任务-乙.md',
		data: NO_MARK_CONTENT,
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
		leaves: [leafFor(main1), leafFor(main2), leafFor(oldShape), leafFor(otherFile), markdownLeaf],
		extraLeaves: [[leafFor(popout)]],
	});

	armOpenTaskViewsForExternalTaskSelection(app, {
		path: PATH,
		preWriteContent: NO_MARK_CONTENT,
		nextContent,
		plan,
		extraWorkspaces: app.extraWorkspaces,
	});

	assert.equal(calls.length, 3);
	const byLabel = new Map(calls.map((item) => [item.label, item]));
	for (const label of ['main1', 'main2', 'popout']) {
		assert.deepEqual(byLabel.get(label).target, {
			path: PATH,
			expectedData: nextContent,
			line: plan.newStartLine,
		});
	}
	assert.equal(byLabel.has('old'), false);
	assert.equal(byLabel.has('other'), false);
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

test('端到端（共享内核）：runCreateTaskFromLinkedText 在 vault.process 回调内就位标记，且与「只看本节」标记同时落到同一视图', async () => {
	const calls = [];
	const view = makeView({
		data: NO_MARK_CONTENT,
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
		calls,
		withZoomSetter: true,
	});
	const { app, events, getContent } = makeWriteApp({
		content: NO_MARK_CONTENT,
		views: [leafFor(view)],
	});
	const targetFile = new TFile(PATH);

	await runCreateTaskFromLinkedText(app, targetFile, '新任务');

	const selectionCalls = calls.filter((item) => item.kind !== 'zoom');
	const zoomCalls = calls.filter((item) => item.kind === 'zoom');
	assert.equal(selectionCalls.length, 1);
	assert.equal(zoomCalls.length, 1);
	const expectedData = getContent();
	assert.deepEqual(selectionCalls[0].target, {
		path: PATH,
		expectedData,
		line: computeTaskBlockInsertion(NO_MARK_CONTENT, ['- [ ] 新任务'], OPTIONS)
			.newStartLine,
	});
	assert.deepEqual(zoomCalls[0].target, {
		path: PATH,
		expectedData,
	});
	assert.match(expectedData, /- \[ \] 新任务/);
	assert.equal(
		expectedData.split('\n')[selectionCalls[0].target.line],
		'- [ ] 新任务',
	);
	assert.deepEqual(events, [
		'process-start',
		'callback-returned',
		'process-end',
	]);
});

test('端到端（共享内核）：runInsertEntryTemplateFromLinkedText 也打选中标记，extraWorkspaces 的 popout 视图同样生效', async () => {
	const calls = [];
	const popView = makeView({
		data: NO_MARK_CONTENT,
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
	const expectedData = getContent();
	assert.deepEqual(calls[0].target, {
		path: PATH,
		expectedData,
		line: computeTaskBlockInsertion(
			NO_MARK_CONTENT,
			['- [ ] 条目主题'],
			OPTIONS,
		).newStartLine,
	});
	assert.equal(
		expectedData.split('\n')[calls[0].target.line],
		'- [ ] 条目主题',
	);
});
