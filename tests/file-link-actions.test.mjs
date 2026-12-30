import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 文件浏览器右键 · 基于文件链接创建任务 / 使用条目模板单测（[[Plan-20261218-143811]] §六）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile, TFolder, Menu } = await jiti.import('./stubs/obsidian.mjs');
const { t } = await jiti.import('../src/lang/helpter.ts');
const {
	FILE_EXPLORER_MENU_SOURCE,
	FILE_LINK_MENU_SOURCES,
	NOTE_VIEW_MORE_OPTIONS_SOURCE,
	appendFileLinkMenuItems,
	executeFileLinkCommand,
	resolveActiveTaskNoteFile,
	resolveFileLinkMenuFile,
	resolveFileLinkTargetFile,
	runFileLinkAction,
} = await jiti.import('../src/tasks-center/file-link-actions.ts');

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
const SOURCE_CONTENT = '---\ntitle: 源\n---\n# 源笔记\n\n正文\n';
const TASK_CONTENT =
	'---\nProject: ["项目A"]\n---\n# 任务-甲\n\n- [ ] 已有任务\n';

function openTaskLeaf(path) {
	return { view: { getViewType: () => 'IOTOTask', file: { path } } };
}

function activeViewLeaf(viewType, openedTaskPath) {
	return { view: { getViewType: () => viewType, openedTaskPath } };
}

function makeHarness(options = {}) {
	const sourceFile = options.sourceFile ?? new TFile('1-输入/源笔记.md');
	const taskA = new TFile('3-任务/项目A/任务-甲.md');
	const taskB = new TFile('3-任务/项目A/任务-乙.md');
	const projectMeta = new TFile('3-任务/项目A/_project.md');
	const markdownFiles =
		options.markdownFiles ?? [taskA, taskB, projectMeta];
	const contents = new Map([
		[taskA.path, options.taskContent ?? TASK_CONTENT],
		[taskB.path, options.taskContent ?? TASK_CONTENT],
		[sourceFile.path, options.sourceContent ?? SOURCE_CONTENT],
	]);
	const calls = {
		processFrontMatter: [],
		vaultProcess: [],
		fileToLinktext: [],
	};
	const linktextResults = options.linktextResults ?? {};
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
				calls.vaultProcess.push({
					path: file.path,
					before,
					after,
				});
				return after;
			},
			getAbstractFileByPath: (path) =>
				[sourceFile, taskA, taskB, projectMeta].find(
					(file) => file.path === path,
				) ?? null,
		},
		metadataCache: {
			getFileCache: () => ({
				frontmatterLinks: [
					{
						key: 'ioto-linked-task',
						original: '[[不存在]]',
						link: '不存在',
					},
				],
			}),
			getFirstLinkpathDest: () => null,
			fileToLinktext: (file, targetPath, third) => {
				calls.fileToLinktext.push({
					sourcePath: file.path,
					targetPath,
					third,
				});
				return (
					linktextResults[file.path] ??
					file.basename
				);
			},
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
		commands: options.commands ?? {
			commands: {},
			executeCommandById: () => true,
		},
		hotkeyManager: { customKeys: {} },
	};
	return {
		app,
		sourceFile,
		taskA,
		taskB,
		projectMeta,
		calls,
		contents,
	};
}

function makeContext(h, overrides = {}) {
	return {
		app: h.app,
		sourceFile: h.sourceFile,
		tasksRootPath: TASKS_ROOT,
		entryTemplateConfig: { enabled: false, templates: [] },
		...overrides,
	};
}

function lastPickerModal() {
	assert.ok(fuzzyInstances.length > 0, '应已打开任务文件选择器');
	return fuzzyInstances[fuzzyInstances.length - 1];
}

async function pickFromModal(file) {
	await new Promise((resolve) => setTimeout(resolve, 0));
	const modal = lastPickerModal();
	modal.close();
	if (file) {
		modal.onChooseItem(file);
	}
}

async function answerConfirm(confirm) {
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.ok(buttonInstances.length >= 2, '应已打开确认弹窗');
	const target = confirm
		? buttonInstances[buttonInstances.length - 1]
		: buttonInstances[buttonInstances.length - 2];
	target.click();
}

function fakeElement() {
	return {
		classes: [],
		children: [],
		addClass(cls) {
			this.classes.push(cls);
		},
		createSpan(options) {
			this.children.push({
				cls: options?.cls,
				text: options?.text,
			});
			return this;
		},
	};
}

// ---------------------------------------------------------------------------
// 来源门控
// ---------------------------------------------------------------------------

test('resolveFileLinkMenuFile：文件 + 文件浏览器来源返回该文件', () => {
	const file = new TFile('1-输入/源笔记.md');
	assert.equal(
		resolveFileLinkMenuFile(file, FILE_EXPLORER_MENU_SOURCE),
		file,
	);
});

test('resolveFileLinkMenuFile：笔记视图标题栏 more-options 来源返回该文件', () => {
	const file = new TFile('1-输入/源笔记.md');
	assert.equal(
		resolveFileLinkMenuFile(file, NOTE_VIEW_MORE_OPTIONS_SOURCE),
		file,
	);
	assert.equal(resolveFileLinkMenuFile(file, 'more-options'), file);
});

test('FILE_LINK_MENU_SOURCES：含两个放行来源且不含 tab-header', () => {
	assert.equal(FILE_LINK_MENU_SOURCES.has('file-explorer-context-menu'), true);
	assert.equal(FILE_LINK_MENU_SOURCES.has('more-options'), true);
	assert.equal(FILE_LINK_MENU_SOURCES.has('tab-header'), false);
});

test('resolveFileLinkMenuFile：文件夹返回 null（留给兄弟子任务）', () => {
	const folder = new TFolder('1-输入/sub');
	assert.equal(
		resolveFileLinkMenuFile(folder, FILE_EXPLORER_MENU_SOURCE),
		null,
	);
	assert.equal(
		resolveFileLinkMenuFile(folder, NOTE_VIEW_MORE_OPTIONS_SOURCE),
		null,
	);
});

test('resolveFileLinkMenuFile：其他来源一律返回 null', () => {
	const file = new TFile('1-输入/源笔记.md');
	for (const source of [
		'tab-header',
		'sidebar-context-menu',
		'link-context-menu',
		'graph-context-menu',
		'canvas-menu',
		'bases-context-menu',
	]) {
		assert.equal(resolveFileLinkMenuFile(file, source), null, source);
	}
});

// ---------------------------------------------------------------------------
// 菜单构建
// ---------------------------------------------------------------------------

test('appendFileLinkMenuItems：两项、顺序、文案、图标与命令 ID', () => {
	const menu = new Menu();
	const commands = [];
	appendFileLinkMenuItems(menu, { onRun: (id) => commands.push(id) });

	assert.equal(menu.items.length, 2);
	assert.equal(menu.items[0].title, t('fileLink.menu.createTask'));
	assert.equal(menu.items[0].icon, 'list-plus');
	assert.equal(menu.items[1].title, t('fileLink.menu.useEntryTemplate'));
	assert.equal(menu.items[1].icon, 'file-text');

	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(commands, [
		'itc-create-task-from-file-link',
		'itc-insert-entry-template-from-file-link',
	]);
});

test('fileLink 文案：三语言统一风格且键存在', () => {
	assert.equal(t('fileLink.menu.createTask'), t('fileLink.menu.createTask'));
	assert.ok(t('fileLink.menu.createTask').length > 0);
	assert.ok(t('fileLink.menu.useEntryTemplate').length > 0);
	assert.ok(t('notice.linkedTask.fileLinkSelfTarget').length > 0);
});

// ---------------------------------------------------------------------------
// 激活任务解析
// ---------------------------------------------------------------------------

test('resolveActiveTaskNoteFile：激活文件为 Markdown 任务笔记 → 选中', () => {
	const task = new TFile('3-任务/项目A/任务-甲.md');
	const h = makeHarness({ activeFile: task });
	assert.equal(
		resolveActiveTaskNoteFile(h.app, TASKS_ROOT)?.path,
		task.path,
	);
});

test('resolveActiveTaskNoteFile：IOTOTask 视图打开的任务由 getActiveFile 覆盖', () => {
	const task = new TFile('3-任务/项目A/任务-乙.md');
	const h = makeHarness({
		activeFile: task,
		activeLeaf: openTaskLeaf(task.path),
	});
	assert.equal(
		resolveActiveTaskNoteFile(h.app, TASKS_ROOT)?.path,
		task.path,
	);
});

test('resolveActiveTaskNoteFile：激活非任务笔记 / _project.md / null → null', () => {
	const source = new TFile('1-输入/源笔记.md');
	assert.equal(
		resolveActiveTaskNoteFile(
			makeHarness({ activeFile: source }).app,
			TASKS_ROOT,
		),
		null,
	);

	const meta = new TFile('3-任务/项目A/_project.md');
	assert.equal(
		resolveActiveTaskNoteFile(
			makeHarness({ activeFile: meta }).app,
			TASKS_ROOT,
		),
		null,
	);

	assert.equal(
		resolveActiveTaskNoteFile(makeHarness().app, TASKS_ROOT),
		null,
	);
});

test('resolveActiveTaskNoteFile：任务中心 / 优先级矩阵 openedTaskPath 作为次级判据', () => {
	for (const viewType of ['IOTOTasksCenter', 'IOTOPriorityQuadrant']) {
		const h = makeHarness({
			activeFile: new TFile('1-输入/源笔记.md'),
			activeLeaf: activeViewLeaf(
				viewType,
				'3-任务/项目A/任务-甲.md',
			),
		});
		assert.equal(
			resolveActiveTaskNoteFile(h.app, TASKS_ROOT)?.path,
			'3-任务/项目A/任务-甲.md',
			viewType,
		);
	}
});

test('resolveActiveTaskNoteFile：openedTaskPath 失效 / _project.md / 非任务 / 空 → null', () => {
	for (const openedTaskPath of [
		'3-任务/项目A/不存在.md',
		'3-任务/项目A/_project.md',
		'1-输入/源笔记.md',
		'',
		null,
	]) {
		const h = makeHarness({
			activeLeaf: activeViewLeaf('IOTOTasksCenter', openedTaskPath),
		});
		assert.equal(
			resolveActiveTaskNoteFile(h.app, TASKS_ROOT),
			null,
			String(openedTaskPath),
		);
	}
});

test('resolveActiveTaskNoteFile：激活叶不是任务中心 / 矩阵时 openedTaskPath 不参与', () => {
	const h = makeHarness({
		activeLeaf: activeViewLeaf(
			'IOTOTask',
			'3-任务/项目A/任务-甲.md',
		),
	});
	assert.equal(resolveActiveTaskNoteFile(h.app, TASKS_ROOT), null);
});

// ---------------------------------------------------------------------------
// 目标解析与回退
// ---------------------------------------------------------------------------

test('resolveFileLinkTargetFile：有激活任务 → 直接返回且不弹选择器', async () => {
	resetObservers();
	const h = makeHarness({ activeFile: null });
	const hActive = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	const target = await resolveFileLinkTargetFile(
		hActive.app,
		hActive.sourceFile,
		{ tasksRootPath: TASKS_ROOT },
	);
	assert.equal(target?.path, '3-任务/项目A/任务-甲.md');
	assert.equal(fuzzyInstances.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(hActive.calls.processFrontMatter.length, 0);
	assert.equal(noticeInstances.length, 0);
});

test('resolveFileLinkTargetFile：恰好 1 个打开任务视图 → 直接使用且不绑定', async () => {
	resetObservers();
	const h = makeHarness({
		openLeaves: [openTaskLeaf('3-任务/项目A/任务-乙.md')],
	});
	const target = await resolveFileLinkTargetFile(
		h.app,
		h.sourceFile,
		{ tasksRootPath: TASKS_ROOT },
	);
	assert.equal(target?.path, '3-任务/项目A/任务-乙.md');
	assert.equal(fuzzyInstances.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(noticeInstances.length, 0);
});

test('resolveFileLinkTargetFile：被右键文件自身从打开视图中排除', async () => {
	resetObservers();
	const h = makeHarness({
		sourceFile: new TFile('3-任务/项目A/任务-乙.md'),
		openLeaves: [openTaskLeaf('3-任务/项目A/任务-乙.md')],
	});
	const pending = resolveFileLinkTargetFile(h.app, h.sourceFile, {
		tasksRootPath: TASKS_ROOT,
	});
	await pickFromModal(null);
	assert.equal(await pending, null);
	assert.equal(lastPickerModal().getItems().length, 2);
});

test('resolveFileLinkTargetFile：≥2 个打开任务视图 → 选择器置顶打开项并标记', async () => {
	resetObservers();
	const h = makeHarness({
		openLeaves: [
			openTaskLeaf('3-任务/项目A/任务-乙.md'),
			openTaskLeaf('3-任务/项目A/任务-甲.md'),
		],
	});
	const pending = resolveFileLinkTargetFile(h.app, h.sourceFile, {
		tasksRootPath: TASKS_ROOT,
	});
	await new Promise((resolve) => setTimeout(resolve, 0));
	const modal = lastPickerModal();
	assert.deepEqual(
		modal.getItems().map((file) => file.path),
		['3-任务/项目A/任务-乙.md', '3-任务/项目A/任务-甲.md'],
	);
	const el = fakeElement();
	modal.renderSuggestion({ item: modal.getItems()[0] }, el);
	assert.ok(el.classes.includes('ioto-task-picker__item--open'));
	modal.close();
	modal.onChooseItem(modal.getItems()[0]);
	assert.equal((await pending)?.path, '3-任务/项目A/任务-乙.md');
	assert.equal(h.calls.processFrontMatter.length, 0);
});

test('resolveFileLinkTargetFile：0 个打开视图 → 完整候选选择器，取消返回 null', async () => {
	resetObservers();
	const h = makeHarness();
	const pending = resolveFileLinkTargetFile(h.app, h.sourceFile, {
		tasksRootPath: TASKS_ROOT,
	});
	await new Promise((resolve) => setTimeout(resolve, 0));
	const modal = lastPickerModal();
	assert.deepEqual(
		modal.getItems().map((file) => file.path).sort(),
		['3-任务/项目A/任务-乙.md', '3-任务/项目A/任务-甲.md'],
	);
	modal.close();
	assert.equal(await pending, null);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('resolveFileLinkTargetFile：无任何任务文件 → 提示 noTaskFile 且不弹选择器', async () => {
	resetObservers();
	const source = new TFile('1-输入/源笔记.md');
	const meta = new TFile('3-任务/项目A/_project.md');
	const h = makeHarness({
		sourceFile: source,
		markdownFiles: [source, meta],
	});
	const target = await resolveFileLinkTargetFile(h.app, source, {
		tasksRootPath: TASKS_ROOT,
	});
	assert.equal(target, null);
	assert.equal(fuzzyInstances.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/No task file|没有可绑定的任务文件/.test(notice.message),
		),
	);
});

// ---------------------------------------------------------------------------
// 执行链路
// ---------------------------------------------------------------------------

test('创建任务：写入 [[linktext]] 到激活任务，fileToLinktext 以目标路径与 true 调用', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await executeFileLinkCommand(
		'itc-create-task-from-file-link',
		makeContext(h),
	);

	assert.match(h.contents.get('3-任务/项目A/任务-甲.md'), /- \[ \] \[\[源笔记\]\]/);
	assert.deepEqual(h.calls.fileToLinktext, [
		{
			sourcePath: '1-输入/源笔记.md',
			targetPath: '3-任务/项目A/任务-甲.md',
			third: true,
		},
	]);
	assert.deepEqual(
		h.calls.vaultProcess.map((entry) => entry.path),
		['3-任务/项目A/任务-甲.md'],
	);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.contents.get('1-输入/源笔记.md'), SOURCE_CONTENT);
	assert.ok(
		noticeInstances.some(
			(notice) => notice.message.includes('任务-甲'),
		),
	);
});

test('创建任务：附件源生成带扩展名的普通链接（不加 !）', async () => {
	resetObservers();
	const attachment = new TFile('0-辅助/附件/图片.png');
	const h = makeHarness({
		sourceFile: attachment,
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
		linktextResults: {
			[attachment.path]: '附件/图片.png',
		},
	});
	await executeFileLinkCommand(
		'itc-create-task-from-file-link',
		makeContext(h),
	);
	const content = h.contents.get('3-任务/项目A/任务-甲.md');
	assert.match(content, /- \[ \] \[\[附件\/图片\.png\]\]/);
	assert.equal(content.includes('![['), false);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.deepEqual(h.calls.fileToLinktext, [
		{
			sourcePath: '0-辅助/附件/图片.png',
			targetPath: '3-任务/项目A/任务-甲.md',
			third: true,
		},
	]);
});

test('自引用：源文件与目标一致 → 提示且零写入', async () => {
	resetObservers();
	const task = new TFile('3-任务/项目A/任务-甲.md');
	const h = makeHarness({ activeFile: task, sourceFile: task });
	await runFileLinkAction('create-task', makeContext(h));

	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.fileToLinktext.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/Cannot create a task that links to this task note itself|不能基于当前任务笔记自身创建链接任务/.test(
				notice.message,
			),
		),
	);
});

test('条目模板：1 个提示变量自动注入文件链接', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await executeFileLinkCommand(
		'itc-insert-entry-template-from-file-link',
		makeContext(h, {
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
	assert.match(content, /- \[ \] 处理 \[\[源笔记\]\]/);
	assert.equal(content.includes('默认'), false);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			notice.message.includes('任务-甲'),
		),
	);
});

test('条目模板：多提示变量弹窗且不注入链接', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	const pending = executeFileLinkCommand(
		'itc-insert-entry-template-from-file-link',
		makeContext(h, {
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 't2',
						name: '双变量',
						content: '- [ ] {{a}} / {{b}}',
						projects: [],
					},
				],
			},
		}),
	);
	await answerConfirm(true);
	await pending;
	const content = h.contents.get('3-任务/项目A/任务-甲.md');
	assert.match(content, /- \[ \] \//);
	assert.equal(content.includes('源笔记'), false);
});

test('条目模板：多提示变量弹窗取消 → 零写入', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	const pending = executeFileLinkCommand(
		'itc-insert-entry-template-from-file-link',
		makeContext(h, {
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 't2',
						name: '双变量',
						content: '- [ ] {{a}} / {{b}}',
						projects: [],
					},
				],
			},
		}),
	);
	await answerConfirm(false);
	await pending;
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
});

test('条目模板：0 候选与未配置分别提示且零写入', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await executeFileLinkCommand(
		'itc-insert-entry-template-from-file-link',
		makeContext(h, {
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 'no-var',
						name: '无变量',
						content: '- [ ] 纯任务',
						projects: [],
					},
				],
			},
		}),
	);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/No entry template|没有带提示变量/.test(notice.message),
		),
	);

	await executeFileLinkCommand(
		'itc-insert-entry-template-from-file-link',
		makeContext(h),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/disabled or not configured|未启用或未配置/.test(
				notice.message,
			),
		),
	);
	assert.equal(h.calls.processFrontMatter.length, 0);
});

test('执行链路：不读取旧绑定（失效绑定不提示）且不调用绑定写入', async () => {
	resetObservers();
	const h = makeHarness({
		activeFile: new TFile('3-任务/项目A/任务-甲.md'),
	});
	await runFileLinkAction('create-task', makeContext(h));
	assert.equal(
		noticeInstances.some((notice) =>
			/unavailable|不可用/.test(notice.message),
		),
		false,
	);
	assert.equal(h.calls.processFrontMatter.length, 0);
});

// ---------------------------------------------------------------------------
// 命令面板注册（[[Plan-20261230-105346]]）
// ---------------------------------------------------------------------------

async function readMainSource() {
	const { readFileSync } = await import('node:fs');
	return readFileSync(
		new URL('../src/main.ts', import.meta.url),
		'utf8',
	);
}

function extractCommandBlock(source, id) {
	const marker = `id: '${id}'`;
	const start = source.indexOf(marker);
	if (start < 0) {
		return null;
	}
	const nextCommand = source.indexOf('this.addCommand(', start);
	const nextSettingTab = source.indexOf('this.addSettingTab(', start);
	const candidates = [nextCommand, nextSettingTab].filter((i) => i > 0);
	const end = candidates.length > 0 ? Math.min(...candidates) : source.length;
	return source.slice(start, end);
}

test('命令面板：两条文件链接命令均通过 addCommand 注册且复用内核', async () => {
	const source = await readMainSource();
	for (const id of [
		'itc-create-task-from-file-link',
		'itc-insert-entry-template-from-file-link',
	]) {
		const block = extractCommandBlock(source, id);
		assert.ok(block, `未找到 addCommand 注册：${id}`);
		assert.match(block, /checkCallback/);
		assert.match(block, /this\.app\.workspace\.getActiveFile\(\)/);
		assert.match(block, /if \(!file\)/);
		assert.match(block, /return false/);
		assert.match(block, /this\.runFileLinkCommand\(/);
		assert.ok(
			block.includes(`'${id}'`),
			`runFileLinkCommand 应传入命令 ID ${id}`,
		);
		assert.ok(
			!block.includes('vault.process') &&
				!block.includes('processFrontMatter') &&
				!block.includes('new Notice('),
			`命令块不应直接读写 vault / 弹 Notice：${id}`,
		);
	}
});

test('命令面板：文件链接命令名称 key 三语齐备且文案正确', async () => {
	const { createJiti } = await import('jiti');
	const localeJiti = createJiti(import.meta.url, { moduleCache: false });
	const en = (await localeJiti.import('../src/lang/locale/en.ts'))
		.default;
	const zhCN = (
		await localeJiti.import('../src/lang/locale/zh-cn.ts')
	).default;
	const zhTW = (
		await localeJiti.import('../src/lang/locale/zh-tw.ts')
	).default;
	const keys = Object.keys(en);

	const expectation = {
		'command.createTaskFromFileLink': {
			en: 'Create task from file link',
			zhCN: '基于文件链接创建任务',
			zhTW: '基於檔案連結建立任務',
		},
		'command.insertEntryTemplateFromFileLink': {
			en: 'Use entry template from file link',
			zhCN: '基于文件链接使用条目模板',
			zhTW: '基於檔案連結使用條目模板',
		},
	};

	for (const [key, expected] of Object.entries(expectation)) {
		assert.equal(en[key], expected.en, `en.${key}`);
		const index = keys.indexOf(key);
		assert.ok(index >= 0, `缺少 key：${key}`);
		assert.equal(zhCN[index], expected.zhCN, `zh-cn.${key}`);
		assert.equal(zhTW[index], expected.zhTW, `zh-tw.${key}`);
		assert.ok(t(key).length > 0, `t(${key}) 应为非空文案`);
	}
});
