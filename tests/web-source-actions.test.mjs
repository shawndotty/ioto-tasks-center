import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// Web viewer 来源适配单测（[[Plan-20261230-093510]] S5）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile, Menu } = await jiti.import('./stubs/obsidian.mjs');
const { t } = await jiti.import('../src/lang/helpter.ts');
const {
	appendWebSourceMenuItems,
	buildWebPageLinkText,
	getActiveWebViewer,
	getWebViewerFromLeaf,
	readWebPageTitle,
	readWebPageUrl,
	readWebSelection,
	runWebSourceAction,
} = await jiti.import('../src/tasks-center/web-source-actions.ts');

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

function webviewerView(overrides = {}) {
	return {
		getViewType: () => 'webviewer',
		url: 'https://example.com/a',
		title: '标题',
		mode: 'webview',
		...overrides,
	};
}

function webviewerLeaf(overrides = {}) {
	return { view: webviewerView(overrides), parent: null };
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

function lastPickerModal() {
	assert.ok(fuzzyInstances.length > 0, '应已打开任务文件选择器');
	return fuzzyInstances[fuzzyInstances.length - 1];
}

function fakeReaderView(options = {}) {
	const inside = options.inside ?? true;
	const selectionText = options.selectionText ?? '  多行\r\n选区  ';
	const rangeCount = options.rangeCount ?? 1;
	const container = {
		ownerDocument: null,
		contains: (node) => inside && node === 'inside-node',
	};
	const doc = {
		getSelection: () => ({
			rangeCount,
			getRangeAt: () => ({
				commonAncestorContainer: options.ancestor ?? 'inside-node',
			}),
			toString: () => selectionText,
		}),
	};
	container.ownerDocument = doc;
	const contentEl = {
		querySelector: (selector) =>
			selector === '.reader-mode-content' ? container : null,
		ownerDocument: doc,
		contains: container.contains,
	};
	return { getViewType: () => 'webviewer', mode: 'reader', contentEl };
}

// ---------------------------------------------------------------------------
// 视图识别
// ---------------------------------------------------------------------------

test('getWebViewerFromLeaf：webviewer 叶返回视图，其它叶 / 异常返回 null', () => {
	const leaf = webviewerLeaf();
	assert.equal(getWebViewerFromLeaf(leaf), leaf.view);
	assert.equal(getWebViewerFromLeaf({ view: { getViewType: () => 'markdown' } }), null);
	assert.equal(
		getWebViewerFromLeaf({
			view: {
				getViewType: () => {
					throw new Error('boom');
				},
			},
		}),
		null,
	);
	assert.equal(getWebViewerFromLeaf(null), null);
});

test('getActiveWebViewer：主工作区无命中、popout 命中时返回 popout 叶', () => {
	const popoutLeaf = webviewerLeaf();
	const app = {
		workspace: { activeLeaf: { view: { getViewType: () => 'markdown' } } },
	};
	const popout = { activeLeaf: popoutLeaf };
	const result = getActiveWebViewer(app, [popout]);
	assert.equal(result?.leaf, popoutLeaf);
	assert.equal(result?.view.getViewType(), 'webviewer');
	assert.equal(getActiveWebViewer(app, []), null);
});

// ---------------------------------------------------------------------------
// 网址与标题
// ---------------------------------------------------------------------------

test('readWebPageUrl：接受 http(s)，拒绝 about:blank / data / file / 空 / 非字符串', () => {
	assert.equal(
		readWebPageUrl({ url: 'https://example.com/a' }),
		'https://example.com/a',
	);
	assert.equal(
		readWebPageUrl({ url: 'http://example.com/' }),
		'http://example.com/',
	);
	for (const url of [
		'about:blank',
		'data:text/html,hi',
		'file:///tmp/a',
		'',
		'   ',
		123,
		null,
		undefined,
	]) {
		assert.equal(readWebPageUrl({ url }), null, String(url));
	}
	assert.equal(
		readWebPageUrl({ url: 'https://example.com/a', mode: 'error' }),
		null,
	);
});

test('readWebPageUrl：url 缺失回退 getState().url；抛错 / javascript: 拒绝', () => {
	assert.equal(
		readWebPageUrl({
			getState: () => ({ url: 'https://example.com/state' }),
		}),
		'https://example.com/state',
	);
	assert.equal(
		readWebPageUrl({
			getState: () => {
				throw new Error('boom');
			},
		}),
		null,
	);
	assert.equal(
		readWebPageUrl({ getState: () => ({ url: 'javascript:alert(1)' }) }),
		null,
	);
});

test('readWebPageTitle：title 优先、回退 getDisplayText、压缩空白、异常空串', () => {
	assert.equal(readWebPageTitle({ title: '页  面\n标题' }), '页 面 标题');
	assert.equal(
		readWebPageTitle({ title: '', getDisplayText: () => '显示名' }),
		'显示名',
	);
	assert.equal(readWebPageTitle({ title: '' }), '');
	assert.equal(
		readWebPageTitle({
			getDisplayText: () => {
				throw new Error('boom');
			},
		}),
		'',
	);
});

// ---------------------------------------------------------------------------
// 链接文本
// ---------------------------------------------------------------------------

test('buildWebPageLinkText：普通标题、转义、空标题、URL 括号与尖括号', () => {
	assert.equal(
		buildWebPageLinkText('https://example.com/a', '标题'),
		'[标题](https://example.com/a)',
	);
	assert.equal(
		buildWebPageLinkText('https://example.com/a', 'a]b[c\nd'),
		'[a\\]b\\[c d](https://example.com/a)',
	);
	assert.equal(
		buildWebPageLinkText('https://example.com/a', 'a\\b'),
		'[a\\\\b](https://example.com/a)',
	);
	assert.equal(
		buildWebPageLinkText('https://example.com/a', ''),
		'[https://example.com/a](https://example.com/a)',
	);
	assert.equal(
		buildWebPageLinkText('https://example.com/a_(b)', 'T'),
		'[T](<https://example.com/a_(b)>)',
	);
	assert.equal(
		buildWebPageLinkText('https://example.com/a', '标题\n副标题'),
		'[标题 副标题](https://example.com/a)',
	);
	assert.equal(
		buildWebPageLinkText('https://example.com/a<b>', 'T'),
		'[T](<https://example.com/a%3Cb%3E>)',
	);
});

// ---------------------------------------------------------------------------
// 选区读取
// ---------------------------------------------------------------------------

test('readWebSelection：Web 模式从 contentEl webview 读取并规范化', async () => {
	const view = webviewerView({
		contentEl: {
			querySelector: (selector) =>
				selector === 'webview'
					? {
							executeJavaScript: async () =>
								'  多行\r\n选区  ',
						}
					: null,
		},
	});
	assert.deepEqual(await readWebSelection(view), {
		status: 'ok',
		text: '多行 选区',
	});
});

test('readWebSelection：回退 view.webview；非字符串 / reject / 空白 / 无方法', async () => {
	assert.deepEqual(
		await readWebSelection({
			mode: 'webview',
			webview: { executeJavaScript: async () => '文本' },
		}),
		{ status: 'ok', text: '文本' },
	);
	assert.deepEqual(
		await readWebSelection({
			mode: 'webview',
			webview: { executeJavaScript: async () => 123 },
		}),
		{ status: 'unavailable' },
	);
	assert.deepEqual(
		await readWebSelection({
			mode: 'webview',
			webview: {
				executeJavaScript: async () => {
					throw new Error('guest gone');
				},
			},
		}),
		{ status: 'unavailable' },
	);
	assert.deepEqual(
		await readWebSelection({
			mode: 'webview',
			webview: { executeJavaScript: async () => '  \n\t ' },
		}),
		{ status: 'empty' },
	);
	assert.deepEqual(
		await readWebSelection({ mode: 'webview', webview: {} }),
		{ status: 'unavailable' },
	);
	assert.deepEqual(await readWebSelection({ mode: 'webview' }), {
		status: 'unavailable',
	});
});

test('readWebSelection：超时 2s 返回 unavailable', async () => {
	const view = webviewerView({
		webview: {
			executeJavaScript: () => new Promise(() => {}),
		},
	});
	assert.deepEqual(await readWebSelection(view), { status: 'unavailable' });
});

test('readWebSelection：阅读模式限阅读区容器内选区，容器外按 empty', async () => {
	assert.deepEqual(await readWebSelection(fakeReaderView()), {
		status: 'ok',
		text: '多行 选区',
	});
	assert.deepEqual(
		await readWebSelection(fakeReaderView({ inside: false })),
		{ status: 'empty' },
	);
	assert.deepEqual(
		await readWebSelection(fakeReaderView({ rangeCount: 0 })),
		{ status: 'empty' },
	);
});

// ---------------------------------------------------------------------------
// 菜单项
// ---------------------------------------------------------------------------

test('appendWebSourceMenuItems：4 项顺序、文案、图标与命令 ID', () => {
	const menu = new Menu();
	const commands = [];
	appendWebSourceMenuItems(menu, {
		onRun: (id) => commands.push(id),
	});

	assert.equal(menu.items.length, 4);
	assert.deepEqual(
		menu.items.map((item) => item.title),
		[
			t('webSource.menu.createTaskFromPage'),
			t('webSource.menu.useEntryTemplateFromPage'),
			t('webSource.menu.createTaskFromSelection'),
			t('webSource.menu.useEntryTemplateFromPageSelection'),
		],
	);
	assert.deepEqual(
		menu.items.map((item) => item.icon),
		['list-plus', 'file-text', 'list-plus', 'file-text'],
	);
	for (const item of menu.items) {
		item.click();
	}
	assert.deepEqual(commands, [
		'itc-create-task-from-web-page',
		'itc-insert-entry-template-from-web-page',
		'itc-create-task-from-web-selection',
		'itc-insert-entry-template-from-web-selection',
	]);
});

// ---------------------------------------------------------------------------
// 动作编排
// ---------------------------------------------------------------------------

test('runWebSourceAction：web-page + create-task 写入 Markdown 链接任务', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runWebSourceAction('itc-create-task-from-web-page', makeContext(h, {
		leaf: webviewerLeaf({ url: 'https://example.com/a', title: '标题' }),
	}));
	const content = h.contents.get('3-任务/项目A/任务-甲.md');
	assert.match(content, /- \[ \] \[标题\]\(https:\/\/example\.com\/a\)/);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.ok(
		noticeInstances.some((notice) => notice.message.includes('任务-甲')),
	);
});

test('runWebSourceAction：web-page + entry-template 单变量自动注入链接文本', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runWebSourceAction(
		'itc-insert-entry-template-from-web-page',
		makeContext(h, {
			leaf: webviewerLeaf({ url: 'https://example.com/a', title: '标题' }),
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
	assert.match(content, /- \[ \] 处理 \[标题\]\(https:\/\/example\.com\/a\)/);
	assert.equal(h.calls.processFrontMatter.length, 0);
});

test('runWebSourceAction：web-selection + create-task 写入单行任务', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runWebSourceAction(
		'itc-create-task-from-web-selection',
		makeContext(h, {
			leaf: webviewerLeaf({
				mode: 'webview',
				webview: {
					executeJavaScript: async () => '第一行\r\n第二行',
				},
			}),
		}),
	);
	const content = h.contents.get('3-任务/项目A/任务-甲.md');
	assert.match(content, /- \[ \] 第一行 第二行/);
});

test('runWebSourceAction：空选区 / 读取失败给 Notice 且不写盘', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	const before = h.contents.get('3-任务/项目A/任务-甲.md');
	await runWebSourceAction(
		'itc-create-task-from-web-selection',
		makeContext(h, {
			leaf: webviewerLeaf({
				mode: 'webview',
				webview: { executeJavaScript: async () => '   ' },
			}),
		}),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/No text is selected|网页中没有选中内容/.test(notice.message),
		),
	);
	assert.equal(h.contents.get('3-任务/项目A/任务-甲.md'), before);

	resetObservers();
	await runWebSourceAction(
		'itc-create-task-from-web-selection',
		makeContext(h, {
			leaf: webviewerLeaf({
				mode: 'webview',
				webview: {
					executeJavaScript: async () => {
						throw new Error('gone');
					},
				},
			}),
		}),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/Could not read the selection|无法读取网页选中内容/.test(
				notice.message,
			),
		),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('runWebSourceAction：about:blank 网址给 Notice 不写盘', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runWebSourceAction(
		'itc-create-task-from-web-page',
		makeContext(h, { leaf: webviewerLeaf({ url: 'about:blank' }) }),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/no valid page URL|没有可用的网址/.test(notice.message),
		),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('runWebSourceAction：无任务笔记给 noTaskFile 且不写入', async () => {
	resetObservers();
	const meta = new TFile('3-任务/项目A/_project.md');
	const h = makeHarness({ markdownFiles: [meta] });
	await runWebSourceAction(
		'itc-create-task-from-web-page',
		makeContext(h, { leaf: webviewerLeaf() }),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/No task file|没有可绑定的任务文件/.test(notice.message),
		),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(fuzzyInstances.length, 0);
});

test('runWebSourceAction：未传 leaf 时从 activeLeaf 取 webviewer', async () => {
	resetObservers();
	const h = makeHarness({
		activeLeaf: webviewerLeaf({
			url: 'https://example.com/active',
			title: '激活页',
		}),
		openLeaves: [openTaskLeaf('3-任务/项目A/任务-甲.md')],
	});
	await runWebSourceAction(
		'itc-create-task-from-web-page',
		makeContext(h),
	);
	assert.match(
		h.contents.get('3-任务/项目A/任务-甲.md'),
		/- \[ \] \[激活页\]\(https:\/\/example\.com\/active\)/,
	);
});
