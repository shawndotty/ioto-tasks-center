import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// PDF 来源适配单测（[[Plan-20261230-100637]] S4）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile, Menu } = await jiti.import('./stubs/obsidian.mjs');
const { t } = await jiti.import('../src/lang/helpter.ts');
const {
	appendPdfSelectionMenuItems,
	getActivePdfView,
	getPdfViewFromLeaf,
	readPdfSelection,
	runPdfSourceAction,
} = await jiti.import('../src/tasks-center/pdf-source-actions.ts');

const noticeInstances = (globalThis.__iotoNoticeInstances ??= []);
const fuzzyInstances = (globalThis.__iotoFuzzyPickerInstances ??= []);
const buttonInstances = (globalThis.__iotoButtonInstances ??= []);
const modalInstances = (globalThis.__iotoModalInstances ??= []);

function resetObservers() {
	noticeInstances.length = 0;
	fuzzyInstances.length = 0;
	buttonInstances.length = 0;
	modalInstances.length = 0;
}

const TASKS_ROOT = '3-任务';
const TASK_CONTENT =
	'---\nProject: ["项目A"]\n---\n# 任务-甲\n\n- [ ] 已有任务\n';

function openTaskLeaf(path) {
	return { view: { getViewType: () => 'IOTOTask', file: { path } } };
}

function fakePdfView(options = {}) {
	const container = {
		contains: (node) => options.inside !== false && node === 'inside-node',
		ownerDocument: null,
	};
	const range = {
		commonAncestorContainer: options.ancestor ?? 'inside-node',
		startContainer: options.startContainer ?? 'inside-node',
	};
	const selection = {
		rangeCount: options.rangeCount ?? 1,
		isCollapsed: options.isCollapsed ?? false,
		getRangeAt: () => range,
		toString: () => options.selectionText ?? '  第一行\r\n第二行  ',
	};
	const doc = {
		defaultView: options.win === false ? null : { getSelection: () => selection },
	};
	if (options.getSelectionThrows) {
		doc.defaultView = {
			getSelection: () => {
				throw new Error('boom');
			},
		};
	}
	if (options.noGetSelection) {
		doc.defaultView = {};
	}
	container.ownerDocument = doc;
	const contentEl = {
		querySelector: (selector) =>
			selector === '.pdf-viewer-container'
				? options.container === false
					? null
					: container
				: null,
	};
	return {
		getViewType: () => 'pdf',
		contentEl,
		containerEl: options.win === false ? null : { win: doc.defaultView },
	};
}

function pdfLeaf(options = {}) {
	return { view: fakePdfView(options), parent: null };
}

function pageStartContainer(pageNumber) {
		const pageEl = {
			getAttribute: (name) =>
				name === 'data-page-number' ? pageNumber : null,
		};
	return {
		nodeType: 1,
		closest: (selector) => (selector === '.page' ? pageEl : null),
	};
}

function makeHarness(options = {}) {
	const taskA = new TFile('3-任务/项目A/任务-甲.md');
	const taskB = new TFile('3-任务/项目A/任务-乙.md');
	const projectMeta = new TFile('3-任务/项目A/_project.md');
	const markdownFiles =
		options.markdownFiles ?? [taskA, taskB, projectMeta];
	const contents = new Map([
		[taskA.path, options.taskContent ?? TASK_CONTENT],
		[taskB.path, options.taskContent ?? TASK_CONTENT],
	]);
	const calls = {
		processFrontMatter: [],
		vaultProcess: [],
	};
	const app = {
		vault: {
			configDir: '',
			getMarkdownFiles: () => markdownFiles,
			read: async (file) => contents.get(file.path) ?? '',
			cachedRead: async (file) => contents.get(file.path) ?? '',
			process: async (file, fn) => {
				const before = contents.get(file.path) ?? '';
				const after = fn(before);
				contents.set(file.path, after);
				calls.vaultProcess.push({ path: file.path, before, after });
				return after;
			},
			getAbstractFileByPath: (path) =>
				[taskA, taskB, projectMeta].find(
					(file) => file.path === path,
				) ?? null,
		},
		metadataCache: {
			getFileCache: () => ({ frontmatterLinks: [] }),
			getFirstLinkpathDest: () => null,
			fileToLinktext: (file) => file.basename,
		},
		fileManager: {
			processFrontMatter: async (file) => {
				calls.processFrontMatter.push(file.path);
			},
		},
		workspace: {
			getActiveFile: () => options.activeFile ?? null,
			activeLeaf: options.activeLeaf ?? null,
			iterateAllLeaves: (callback) => {
				for (const leaf of options.openLeaves ?? []) {
					callback(leaf);
				}
			},
		},
		commands: {
			commands: {},
			executeCommandById: () => true,
		},
		hotkeyManager: { customKeys: {} },
	};
	return { app, taskA, taskB, projectMeta, calls, contents };
}

function makeContext(h, overrides = {}) {
	return {
		app: h.app,
		tasksRootPath: TASKS_ROOT,
		entryTemplateConfig: { enabled: false, templates: [] },
		...overrides,
	};
}

// ---------------------------------------------------------------------------
// 视图识别
// ---------------------------------------------------------------------------

test('getPdfViewFromLeaf：pdf 叶返回视图，其它叶 / null / 异常返回 null', () => {
	const leaf = pdfLeaf();
	assert.equal(getPdfViewFromLeaf(leaf), leaf.view);
	assert.equal(
		getPdfViewFromLeaf({ view: { getViewType: () => 'markdown' } }),
		null,
	);
	assert.equal(getPdfViewFromLeaf(null), null);
	assert.equal(
		getPdfViewFromLeaf({
			view: {
				getViewType: () => {
					throw new Error('boom');
				},
			},
		}),
		null,
	);
});

test('getActivePdfView：主工作区无命中、popout 命中时返回 popout 叶', () => {
	const popoutLeaf = pdfLeaf();
	const app = {
		workspace: { activeLeaf: { view: { getViewType: () => 'markdown' } } },
	};
	const popout = { activeLeaf: popoutLeaf };
	const result = getActivePdfView(app, [popout]);
	assert.equal(result?.leaf, popoutLeaf);
	assert.equal(result?.view.getViewType(), 'pdf');
	assert.equal(getActivePdfView(app, []), null);
});

// ---------------------------------------------------------------------------
// 选区读取
// ---------------------------------------------------------------------------

test('readPdfSelection：无容器 / 无 getSelection / getSelection 抛错 → unavailable', () => {
	assert.deepEqual(readPdfSelection(fakePdfView({ container: false })), {
		status: 'unavailable',
	});
	assert.deepEqual(readPdfSelection(fakePdfView({ noGetSelection: true })), {
		status: 'unavailable',
	});
	assert.deepEqual(readPdfSelection(fakePdfView({ win: false })), {
		status: 'unavailable',
	});
	assert.deepEqual(readPdfSelection(fakePdfView({ getSelectionThrows: true })), {
		status: 'unavailable',
	});
});

test('readPdfSelection：rangeCount 0 / collapsed / 容器外 / 空白 → empty', () => {
	assert.deepEqual(readPdfSelection(fakePdfView({ rangeCount: 0 })), {
		status: 'empty',
	});
	assert.deepEqual(readPdfSelection(fakePdfView({ isCollapsed: true })), {
		status: 'empty',
	});
	assert.deepEqual(readPdfSelection(fakePdfView({ inside: false })), {
		status: 'empty',
	});
	assert.deepEqual(readPdfSelection(fakePdfView({ selectionText: '  \n\t ' })), {
		status: 'empty',
	});
});

test('readPdfSelection：多行 + \\u0000 + 首尾空白 → 单行规范化文本', () => {
	const result = readPdfSelection(
		fakePdfView({ selectionText: '  第一行\r\n\u0000 第二行 \t 第三  ' }),
	);
	assert.equal(result.status, 'ok');
	assert.equal(result.text, '第一行 第二行 第三');
});

test('readPdfSelection：页面号提取与非法值处理', () => {
	const ok = readPdfSelection(
		fakePdfView({ startContainer: pageStartContainer('3') }),
	);
	assert.equal(ok.status, 'ok');
	assert.equal(ok.page, 3);

	for (const page of ['abc', '0', '-1', undefined]) {
		const result = readPdfSelection(
			fakePdfView({ startContainer: pageStartContainer(page) }),
		);
		assert.equal(result.status, 'ok');
		assert.equal('page' in result, false, String(page));
	}

	const textNode = {
		nodeType: 3,
		parentElement: pageStartContainer('7'),
	};
	const result = readPdfSelection(fakePdfView({ startContainer: textNode }));
	assert.equal(result.status, 'ok');
	assert.equal(result.page, 7);
});

// ---------------------------------------------------------------------------
// 菜单项
// ---------------------------------------------------------------------------

test('appendPdfSelectionMenuItems：2 项顺序、文案、图标与命令 ID', () => {
	const menu = new Menu();
	const commands = [];
	appendPdfSelectionMenuItems(menu, {
		onRun: (id) => commands.push(id),
	});

	assert.equal(menu.items.length, 2);
	assert.deepEqual(
		menu.items.map((item) => item.title),
		[
			t('pdfSource.menu.createTaskFromSelection'),
			t('pdfSource.menu.useEntryTemplateFromSelection'),
		],
	);
	assert.deepEqual(
		menu.items.map((item) => item.icon),
		['list-plus', 'file-text'],
	);
	for (const item of menu.items) {
		item.click();
	}
	assert.deepEqual(commands, [
		'itc-create-task-from-pdf-selection',
		'itc-insert-entry-template-from-pdf-selection',
	]);
});

// ---------------------------------------------------------------------------
// 动作编排
// ---------------------------------------------------------------------------

test('runPdfSourceAction：create-task 写入单行任务', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runPdfSourceAction(
		'itc-create-task-from-pdf-selection',
		makeContext(h, {
			leaf: pdfLeaf({ selectionText: '  第一行\r\n第二行  ' }),
		}),
	);
	const content = h.contents.get('3-任务/项目A/任务-甲.md');
	assert.match(content, /- \[ \] 第一行 第二行/);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.ok(
		noticeInstances.some((notice) => notice.message.includes('任务-甲')),
	);
});

test('runPdfSourceAction：entry-template 单变量自动注入选区文本', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runPdfSourceAction(
		'itc-insert-entry-template-from-pdf-selection',
		makeContext(h, {
			leaf: pdfLeaf({ selectionText: '选区内容' }),
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 't1',
						name: '单变量',
						content: '- [ ] 处理 {{topic:默认}}',
						projects: [],
					},
				],
			},
		}),
	);
	const content = h.contents.get('3-任务/项目A/任务-甲.md');
	assert.match(content, /- \[ \] 处理 选区内容/);
	assert.equal(h.calls.processFrontMatter.length, 0);
});

test('runPdfSourceAction：空选区 / 读取失败给 Notice 且不写盘', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	const before = h.contents.get('3-任务/项目A/任务-甲.md');
	await runPdfSourceAction(
		'itc-create-task-from-pdf-selection',
		makeContext(h, { leaf: pdfLeaf({ selectionText: '   ' }) }),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/No text is selected in the PDF|PDF 中没有选中内容/.test(
				notice.message,
			),
		),
	);
	assert.equal(h.contents.get('3-任务/项目A/任务-甲.md'), before);
	assert.equal(h.calls.vaultProcess.length, 0);

	resetObservers();
	await runPdfSourceAction(
		'itc-create-task-from-pdf-selection',
		makeContext(h, { leaf: pdfLeaf({ container: false }) }),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/Could not read the selection from the PDF|无法读取 PDF 选中内容/.test(
				notice.message,
			),
		),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('runPdfSourceAction：无任务笔记给 noTaskFile 且不写入', async () => {
	resetObservers();
	const meta = new TFile('3-任务/项目A/_project.md');
	const h = makeHarness({ markdownFiles: [meta] });
	await runPdfSourceAction(
		'itc-create-task-from-pdf-selection',
		makeContext(h, { leaf: pdfLeaf() }),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/No task file|没有可绑定的任务文件/.test(notice.message),
		),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(fuzzyInstances.length, 0);
});

test('runPdfSourceAction：未传 leaf 时从 activeLeaf 取 PDF 视图', async () => {
	resetObservers();
	const h = makeHarness({
		activeLeaf: pdfLeaf({ selectionText: '激活 PDF 选区' }),
		openLeaves: [openTaskLeaf('3-任务/项目A/任务-甲.md')],
	});
	await runPdfSourceAction(
		'itc-create-task-from-pdf-selection',
		makeContext(h),
	);
	assert.match(
		h.contents.get('3-任务/项目A/任务-甲.md'),
		/- \[ \] 激活 PDF 选区/,
	);
});

test('runPdfSourceAction：activeLeaf 在 popout 命中时也能动作', async () => {
	resetObservers();
	const h = makeHarness({
		activeLeaf: { view: { getViewType: () => 'markdown' } },
		openLeaves: [openTaskLeaf('3-任务/项目A/任务-甲.md')],
	});
	const popout = {
		activeLeaf: pdfLeaf({ selectionText: '弹出窗口选区' }),
		iterateAllLeaves: () => {},
	};
	await runPdfSourceAction(
		'itc-create-task-from-pdf-selection',
		makeContext(h, { extraWorkspaces: [popout] }),
	);
	assert.match(
		h.contents.get('3-任务/项目A/任务-甲.md'),
		/- \[ \] 弹出窗口选区/,
	);
});
