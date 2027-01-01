import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 「只看本节」聚焦态下 appendTaskBlock 的退出判定（[[Plan-20270101-220500]] S4）。
// 语言要在 import 之前定好：`t()` 现读 window.localStorage 的 language。
globalThis.window = globalThis;
globalThis.localStorage = {
	getItem: (key) => (key === 'language' ? 'en' : null),
};

const jiti = createJiti(import.meta.url, {
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const { addTask } = await jiti.import(
	'../src/views/ioto-task/task-view-task-commands.ts',
);
const { quoteYamlString } = await jiti.import(
	'../src/tasks-center/frontmatter-properties.ts',
);
const { PRIMARY_SECTION_PROPERTY } = await jiti.import(
	'../src/tasks-center/primary-section.ts',
);
const { parseSections } = await jiti.import(
	'../src/tasks-center/note-structure.ts',
);

const OPTIONS = { tasksSectionTitle: '任务' };

function withPrimaryMark(title, body) {
	return `---\n${PRIMARY_SECTION_PROPERTY}: ${quoteYamlString(title)}\n---\n${body}`;
}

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

function makeView(options = {}) {
	let content = options.content ?? NO_MARK_CONTENT;
	const events = [];
	const beginEditCalls = [];
	const file = new TFile('3-任务/项目/任务-甲.md');
	const view = {
		file,
		supportsInlineEdit: () => true,
		app: {
			vault: {
				async process(_file, fn) {
					events.push('write');
					content = fn(content);
					return content;
				},
			},
		},
		data: content,
		lastLoadedText: content,
		selectedLine: null,
		editingLine: null,
		continuationLine: null,
		sectionEditLine: null,
		sectionTitleEditLine: null,
		zoomLine: null,
		sectionZoomLine: options.sectionZoomLine ?? null,
		sectionZoomScrollTop: null,
		sectionZoomPrevSelectedLine: null,
		collapsedSections: new Set(),
		async exitSectionZoom() {
			events.push('exitSectionZoom');
			view.sectionZoomLine = null;
		},
		async exitZoom() {
			events.push('exitZoom');
		},
		async commitEdit() {
			events.push('commitEdit');
		},
		destroyActiveEditor() {},
		destroyContinuationEditor() {},
		applyOutcome(outcome) {
			if (outcome.status === 'ok') {
				view.data = outcome.content;
				view.lastLoadedText = outcome.content;
			}
		},
		async reloadFromVault() {},
		renderNote(data) {
			view.data = data;
		},
		async beginEdit(line, caretOffset) {
			events.push('beginEdit');
			beginEditCalls.push({ line, caretOffset });
			view.editingLine = line;
		},
		refreshDeleteButtonVisibility() {},
	};
	return {
		view,
		events,
		beginEditCalls,
		getContent: () => content,
	};
}

function sectionStartLine(content, title) {
	const section = parseSections(content).find((item) => item.title === title);
	assert.ok(section, `未找到节：${title}`);
	return section.startLine;
}

test('聚焦任务节 + 无标记（last-task）：保持放大、不退出、新任务落节内并进入编辑', async () => {
	const { view, events, beginEditCalls, getContent } = makeView({
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '任务'),
	});
	const zoomLine = view.sectionZoomLine;

	await addTask(view);

	assert.equal(events.includes('exitSectionZoom'), false);
	assert.equal(view.sectionZoomLine, zoomLine);
	assert.equal(beginEditCalls.length, 1);

	const after = getContent();
	const lines = after.split('\n');
	const newLine = lines.findIndex((line) => /^- \[ \] $/.test(line));
	assert.ok(newLine > 0);
	assert.equal(beginEditCalls[0].line, newLine);
	assert.ok(newLine > sectionStartLine(after, '任务'));
	assert.ok(newLine < sectionStartLine(after, '复盘'));
});

test('聚焦任务节 + ioto-primary-task-section: 任务：保持放大并落主任务区', async () => {
	const content = withPrimaryMark(
		'任务',
		'# 目标\n目标内容\n\n# 任务\n- [ ] 甲\n\n# 复盘\n复盘内容\n',
	);
	const { view, events, beginEditCalls, getContent } = makeView({
		content,
		sectionZoomLine: sectionStartLine(content, '任务'),
	});
	const zoomLine = view.sectionZoomLine;

	await addTask(view);

	assert.equal(events.includes('exitSectionZoom'), false);
	assert.equal(view.sectionZoomLine, zoomLine);
	assert.equal(beginEditCalls.length, 1);
	const after = getContent();
	const newLine = after
		.split('\n')
		.findIndex((line) => /^- \[ \] $/.test(line));
	assert.ok(newLine > 0 && newLine < sectionStartLine(after, '复盘'));
});

test('聚焦目标节（落点在节外）：退出放大，顺序为 commitEdit → exitSectionZoom → write → beginEdit', async () => {
	const { view, events, beginEditCalls, getContent } = makeView({
		sectionZoomLine: sectionStartLine(NO_MARK_CONTENT, '目标'),
	});

	await addTask(view);

	assert.equal(events.includes('exitSectionZoom'), true);
	assert.equal(view.sectionZoomLine, null);
	const order = ['commitEdit', 'exitSectionZoom', 'write', 'beginEdit'].map(
		(event) => events.indexOf(event),
	);
	assert.ok(order.every((index) => index >= 0));
	assert.deepEqual([...order].sort((a, b) => a - b), order);
	assert.equal(beginEditCalls.length, 1);
	const after = getContent();
	const lines = after.split('\n');
	assert.match(lines[beginEditCalls[0].line], /^- \[ \] $/);
});

test('聚焦空任务节（tasks-section 分支）：保持放大，新任务插到标题下一行', async () => {
	// 测试语言为 en，`tasksSectionTitle` 解析为 "Tasks"。
	const content = ['# 目标', '内容', '', '# Tasks', '', '# 复盘', '内容'].join(
		'\n',
	);
	const { view, events, beginEditCalls, getContent } = makeView({
		content,
		sectionZoomLine: sectionStartLine(content, 'Tasks'),
	});

	await addTask(view);

	assert.equal(events.includes('exitSectionZoom'), false);
	assert.notEqual(view.sectionZoomLine, null);
	assert.equal(beginEditCalls.length, 1);
	const lines = getContent().split('\n');
	const headingIndex = lines.indexOf('# Tasks');
	assert.equal(beginEditCalls[0].line, headingIndex + 1);
	assert.match(lines[headingIndex + 1], /^- \[ \] $/);
});

test('聚焦末节 + new-section 分支：退出放大', async () => {
	const content = '# 目标\n内容';
	const { view, events } = makeView({
		content,
		sectionZoomLine: sectionStartLine(content, '目标'),
	});

	await addTask(view);

	assert.equal(events.includes('exitSectionZoom'), true);
	assert.equal(view.sectionZoomLine, null);
});
