import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 剪贴板外部来源动作单测（[[Plan-20270101-173457]] S4）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const { t } = await jiti.import('../src/lang/helpter.ts');
const { runClipboardExternalAction } = await jiti.import(
	'../src/tasks-center/clipboard-source-actions.ts',
);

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

function noticeMessages() {
	return noticeInstances.map((notice) => notice.message);
}

const TASKS_ROOT = '3-任务';
const TASK_CONTENT =
	'---\nProject: ["项目A"]\nSubject: ["主题甲"]\n---\n# 任务-甲\n\n- [ ] 已有任务\n';
const SOURCE_CONTENT = '# 源笔记\n\n正文\n';

function openTaskLeaf(path, options = {}) {
	const leaf = {
		view: {
			getViewType: () => 'IOTOTask',
			file: { path },
			...(options.flushInlineEdits
				? { flushInlineEdits: options.flushInlineEdits }
				: {}),
		},
		parent: options.parent ?? null,
	};
	return leaf;
}

function makeHarness(options = {}) {
	const sourceFile = options.sourceFile ?? new TFile('1-输入/源笔记.md');
	const taskA = new TFile('3-任务/项目A/任务-甲.md');
	const taskB = new TFile('3-任务/项目A/任务-乙.md');
	const projectMeta = new TFile('3-任务/项目A/_project.md');
	const markdownFiles =
		options.markdownFiles ?? [sourceFile, taskA, taskB, projectMeta];
	const contents = new Map([
		[taskA.path, options.taskAContent ?? TASK_CONTENT],
		[taskB.path, options.taskBContent ?? TASK_CONTENT],
		[sourceFile.path, options.sourceContent ?? SOURCE_CONTENT],
	]);
	const events = options.events ?? [];
	const calls = {
		processFrontMatter: [],
		vaultProcess: [],
	};
	const extraWorkspaces = (options.extraLeaves ?? []).map((leaves) => ({
		iterateAllLeaves: (callback) => {
			for (const leaf of leaves) {
				callback(leaf);
			}
		},
	}));
	const app = {
		vault: {
			configDir: '',
			getMarkdownFiles: () => markdownFiles,
			read: async (file) => contents.get(file.path) ?? '',
			cachedRead: async (file) => contents.get(file.path) ?? '',
			process: async (file, fn) => {
				events.push('write');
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
		extraWorkspaces,
	};
	return { app, sourceFile, taskA, taskB, projectMeta, calls, contents, events };
}

function makeContext(h, overrides = {}) {
	return {
		app: h.app,
		tasksRootPath: TASKS_ROOT,
		entryTemplateConfig: { enabled: false, templates: [] },
		extraWorkspaces: h.app.extraWorkspaces,
		readClipboard: async () => ({ status: 'ok', text: '文本' }),
		...overrides,
	};
}

async function settleTicks(count = 4) {
	for (let i = 0; i < count; i += 1) {
		await Promise.resolve();
	}
}

/** 驱动挂起的任务文件选择器：choose 为 null 表示取消（关闭弹窗）。 */
async function drivePicker(actionPromise, choose = null) {
	for (let i = 0; i < 20 && fuzzyInstances.length === 0; i += 1) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
	if (fuzzyInstances.length > 0) {
		const modal = fuzzyInstances[fuzzyInstances.length - 1];
		if (choose) {
			modal.onChooseItem(choose(modal));
		}
		modal.close();
	}
	await actionPromise;
}

/* ------------------------------------------------------------------ *
 * 创建任务（外部路径）
 * ------------------------------------------------------------------ */

test('创建任务：普通笔记 + 唯一打开任务视图 → 写目标文件、换行折叠、带文件名 Notice', async () => {
	resetObservers();
	const h = makeHarness({
		openLeaves: [openTaskLeaf('3-任务/项目A/任务-甲.md')],
	});
	const sourceSnapshot = h.contents.get(h.sourceFile.path);
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({
			status: 'ok',
			text: '  第一行\n第二行  ',
		}),
	}));

	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskA.path);
	assert.match(
		h.calls.vaultProcess[0].after,
		/- \[ \] 第一行 第二行\n?$/,
	);
	assert.equal(h.calls.vaultProcess[0].after.includes('\n第二行'), false);
	assert.deepEqual(noticeMessages(), [
		t('notice.linkedTask.taskCreated', ['任务-甲']),
	]);
	// 当前笔记零改动
	assert.equal(h.contents.get(h.sourceFile.path), sourceSnapshot);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(fuzzyInstances.length, 0);
});

test('创建任务：活动文件本身是任务笔记 → 目标为当前任务笔记', async () => {
	resetObservers();
	const h = makeHarness({ activeFile: new TFile('3-任务/项目A/任务-乙.md') });
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({ status: 'ok', text: '任务文本' }),
	}));

	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskB.path);
	assert.match(h.calls.vaultProcess[0].after, /- \[ \] 任务文本\n?$/);
	assert.deepEqual(noticeMessages(), [
		t('notice.linkedTask.taskCreated', ['任务-乙']),
	]);
});

/* ------------------------------------------------------------------ *
 * 条目模板（外部路径）
 * ------------------------------------------------------------------ */

test('条目模板：按目标 frontmatter Project 过滤候选，单变量自动注入规范化文本', async () => {
	resetObservers();
	const h = makeHarness({ activeFile: new TFile('3-任务/项目A/任务-甲.md') });
	await runClipboardExternalAction(
		'itc-insert-entry-template-from-clipboard',
		makeContext(h, {
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 'other',
						name: '其他项目模板',
						content: '- [ ] 不应命中 {{title}}',
						projects: ['项目乙'],
					},
					{
						id: 'one',
						name: '单变量',
						content: '- [ ] 新条目 {{title:默认}}',
						projects: ['项目A'],
					},
				],
			},
			readClipboard: async () => ({
				status: 'ok',
				text: '  剪贴板\n内容  ',
			}),
		}),
	);

	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskA.path);
	assert.match(h.calls.vaultProcess[0].after, /- \[ \] 新条目 剪贴板 内容\n?$/);
	assert.equal(h.calls.vaultProcess[0].after.includes('不应命中'), false);
	assert.deepEqual(noticeMessages(), [
		t('notice.linkedTask.entryCreated', ['任务-甲']),
	]);
});

test('条目模板：未启用 → notConfigured Notice 且不写盘', async () => {
	resetObservers();
	const h = makeHarness({ activeFile: new TFile('3-任务/项目A/任务-甲.md') });
	await runClipboardExternalAction(
		'itc-insert-entry-template-from-clipboard',
		makeContext(h, {
			entryTemplateConfig: { enabled: false, templates: [] },
			readClipboard: async () => ({ status: 'ok', text: '文本' }),
		}),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.deepEqual(noticeMessages(), [
		t('notice.entryTemplate.notConfigured'),
	]);
});

/* ------------------------------------------------------------------ *
 * 目标解析：任务中心 / 优先级矩阵 openedTaskPath
 * ------------------------------------------------------------------ */

test('任务中心 openedTaskPath → 优先写入当前打开的任务文件', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('1-输入/源笔记.md'),
		activeLeaf: {
			view: {
				getViewType: () => 'IOTOTasksCenter',
				openedTaskPath: '3-任务/项目A/任务-乙.md',
			},
		},
	});
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({ status: 'ok', text: '中心文本' }),
	}));
	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskB.path);
	assert.match(h.calls.vaultProcess[0].after, /- \[ \] 中心文本\n?$/);
	assert.equal(fuzzyInstances.length, 0);
});

test('优先级矩阵 openedTaskPath → 优先写入当前打开的任务文件', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: null,
		activeLeaf: {
			view: {
				getViewType: () => 'IOTOPriorityQuadrant',
				openedTaskPath: '3-任务/项目A/任务-甲.md',
			},
		},
	});
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({ status: 'ok', text: '矩阵文本' }),
	}));
	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskA.path);
	assert.equal(fuzzyInstances.length, 0);
});

/* ------------------------------------------------------------------ *
 * 读取状态：先于目标解析，不写盘、不弹选择器
 * ------------------------------------------------------------------ */

test('读取状态：empty / 纯空白 / unavailable → 对应 Notice，不写盘不弹选择器', async () => {
	const cases = [
		{
			result: { status: 'unavailable' },
			notice: t('notice.taskViewClipboard.unavailable'),
		},
		{
			result: { status: 'empty' },
			notice: t('notice.taskViewClipboard.empty'),
		},
		{
			result: { status: 'ok', text: '  \n\t  ' },
			notice: t('notice.taskViewClipboard.empty'),
		},
	];
	for (const item of cases) {
		resetObservers();
		const h = makeHarness({ activeFile: null, openLeaves: [] });
		let reads = 0;
		await runClipboardExternalAction(
			'itc-create-task-from-clipboard',
			makeContext(h, {
				readClipboard: async () => {
					reads += 1;
					return item.result;
				},
			}),
		);
		assert.equal(reads, 1);
		assert.deepEqual(noticeMessages(), [item.notice]);
		assert.equal(h.calls.vaultProcess.length, 0);
		// 候选任务文件有 2 个且无打开任务视图，若走了目标解析会弹选择器
		assert.equal(fuzzyInstances.length, 0);
	}
});

/* ------------------------------------------------------------------ *
 * 无任务文件 / 选择器取消
 * ------------------------------------------------------------------ */

test('无任务文件 → noTaskFile Notice，不写盘不崩溃', async () => {
	resetObservers();
	const sourceFile = new TFile('1-输入/源笔记.md');
	const h = makeHarness({
		sourceFile,
		markdownFiles: [sourceFile],
		activeFile: sourceFile,
	});
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({ status: 'ok', text: '文本' }),
	}));
	assert.deepEqual(noticeMessages(), [t('notice.linkedTask.noTaskFile')]);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('多个打开任务视图 → 弹选择器；取消则不写盘', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('1-输入/源笔记.md'),
		openLeaves: [
			openTaskLeaf('3-任务/项目A/任务-甲.md'),
			openTaskLeaf('3-任务/项目A/任务-乙.md'),
		],
	});
	const promise = runClipboardExternalAction(
		'itc-create-task-from-clipboard',
		makeContext(h, {
			readClipboard: async () => ({ status: 'ok', text: '取消文本' }),
		}),
	);
	await drivePicker(promise, null);
	assert.equal(fuzzyInstances.length, 1);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(noticeInstances.length, 0);
});

test('多个打开任务视图 → 选择器选中后写入选中任务文件', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('1-输入/源笔记.md'),
		openLeaves: [
			openTaskLeaf('3-任务/项目A/任务-甲.md'),
			openTaskLeaf('3-任务/项目A/任务-乙.md'),
		],
	});
	const promise = runClipboardExternalAction(
		'itc-create-task-from-clipboard',
		makeContext(h, {
			readClipboard: async () => ({ status: 'ok', text: '选中文本' }),
		}),
	);
	await drivePicker(promise, () => h.taskB);
	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskB.path);
	assert.match(h.calls.vaultProcess[0].after, /- \[ \] 选中文本\n?$/);
});

/* ------------------------------------------------------------------ *
 * 写前落盘：目标文件上打开的 IOTOTask 叶先 flushInlineEdits
 * ------------------------------------------------------------------ */

test('写前同步：目标文件上的 IOTOTask 叶先 flushInlineEdits，无关叶不调用', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
		openLeaves: [
			openTaskLeaf('3-任务/项目A/任务-甲.md', {
				flushInlineEdits: async () => {
					h.events.push('flush');
				},
			}),
			// 同路径但不是任务视图
			{
				view: {
					getViewType: () => 'markdown',
					file: { path: '3-任务/项目A/任务-甲.md' },
					flushInlineEdits: async () => {
						h.events.push('flush:markdown');
					},
				},
			},
			// 其他任务文件
			openTaskLeaf('3-任务/项目A/任务-乙.md', {
				flushInlineEdits: async () => {
					h.events.push('flush:other');
				},
			}),
		],
	});
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({ status: 'ok', text: '写前同步' }),
	}));

	assert.deepEqual(h.events, ['flush', 'write']);
	assert.equal(h.calls.vaultProcess.length, 1);
	assert.equal(h.calls.vaultProcess[0].path, h.taskA.path);
});

test('写前同步：popout 工作区的目标任务视图同样先 flushInlineEdits', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
		openLeaves: [],
		extraLeaves: [
			[
				openTaskLeaf('3-任务/项目A/任务-甲.md', {
					flushInlineEdits: async () => {
						h.events.push('flush:popout');
					},
				}),
			],
		],
	});
	await runClipboardExternalAction('itc-create-task-from-clipboard', makeContext(h, {
		readClipboard: async () => ({ status: 'ok', text: 'popout 文本' }),
	}));
	assert.deepEqual(h.events, ['flush:popout', 'write']);
});

test('写前同步：模板路径在变量注入完成、真正写盘前才 flushInlineEdits', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
		openLeaves: [
			openTaskLeaf('3-任务/项目A/任务-甲.md', {
				flushInlineEdits: async () => {
					h.events.push('flush');
				},
			}),
		],
	});
	await runClipboardExternalAction(
		'itc-insert-entry-template-from-clipboard',
		makeContext(h, {
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 'one',
						name: '单变量',
						content: '- [ ] 新条目 {{title}}',
						projects: ['项目A'],
					},
				],
			},
			readClipboard: async () => ({ status: 'ok', text: '模板文本' }),
		}),
	);
	assert.deepEqual(h.events, ['flush', 'write']);
});

/* ------------------------------------------------------------------ *
 * 读取顺序：readClipboard 先于目标解析
 * ------------------------------------------------------------------ */

test('读取时机：readClipboard 在目标解析（选择器）之前被调用', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('1-输入/源笔记.md'),
		openLeaves: [
			openTaskLeaf('3-任务/项目A/任务-甲.md'),
			openTaskLeaf('3-任务/项目A/任务-乙.md'),
		],
	});
	let reads = 0;
	const promise = runClipboardExternalAction(
		'itc-create-task-from-clipboard',
		makeContext(h, {
			readClipboard: async () => {
				reads += 1;
				return { status: 'ok', text: '顺序文本' };
			},
		}),
	);
	await settleTicks();
	assert.equal(reads, 1);
	await drivePicker(promise, () => h.taskA);
});
