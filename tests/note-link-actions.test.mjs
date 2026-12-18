import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 标题链接 / Block 链接适配层单测（[[Plan-20261218-102324]] §六）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile, Menu } = await jiti.import('./stubs/obsidian.mjs');
const {
	appendNoteLinkMenuItems,
	appendBlockIdToEditor,
	executeNoteLinkCommand,
	resolveCursorBlock,
	resolveCursorHeading,
	resolveCursorNoteLinkKind,
	runNoteLinkAction,
} = await jiti.import('../src/tasks-center/note-link-actions.ts');
const {
	appendLinkedTaskEditorMenuItems,
} = await jiti.import('../src/tasks-center/editor-context-menu.ts');
const {
	canBindLinkedTaskFile,
	executeLinkedTaskCommand,
	runCreateTaskFromLinkedSelection,
	runInsertEntryTemplateFromLinkedSelection,
} = await jiti.import('../src/tasks-center/linked-task-actions.ts');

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

function pos(line, endLine = line) {
	return {
		start: { line, ch: 0 },
		end: { line: endLine, ch: 0 },
	};
}

function section(type, start, end = start) {
	return { type, position: pos(start, end) };
}

function heading(text, line) {
	return { heading: text, level: 2, position: pos(line) };
}

function listItem(start, end) {
	return { position: pos(start, end) };
}

function makeEditor(lines, cursorLine = 0) {
	const state = {
		lines: [...lines],
		cursor: { line: cursorLine, ch: 0 },
		replaceCalls: [],
	};
	return {
		state,
		getCursor: () => state.cursor,
		getLine: (line) => state.lines[line] ?? '',
		lineCount: () => state.lines.length,
		setCursor: (line) => {
			state.cursor = { line, ch: 0 };
		},
		replaceRange(replacement, from, to) {
			state.replaceCalls.push({
				replacement,
				from,
				to: to ?? null,
			});
			const before = state.lines;
			const fromLine = before[from.line] ?? '';
			const toLine = to ? (before[to.line] ?? '') : fromLine;
			const toCh = to ? to.ch : from.ch;
			const merged =
				fromLine.slice(0, from.ch) +
				replacement +
				toLine.slice(toCh);
			const endLine = to ? to.line : from.line;
			state.lines = [
				...before.slice(0, from.line),
				...merged.split('\n'),
				...before.slice(endLine + 1),
			];
		},
	};
}

function makeHarness(options = {}) {
	const sourceFile = new TFile('1-输入/源笔记.md');
	const targetFile = new TFile('3-任务/项目A/任务-甲.md');
	const editor = makeEditor(
		options.lines ?? ['## 标题'],
		options.cursorLine ?? 0,
	);
	const tasksRootPath = '3-任务';
	const bindingMode = options.binding ?? 'bound';
	let taskContent =
		options.taskContent ??
		'---\nProject: ["项目A"]\n---\n# 任务-甲\n\n- [ ] 已有任务\n';
	const calls = {
		processFrontMatter: [],
		vaultProcess: [],
		vaultRead: [],
		frontmatterWrites: [],
		events: [],
	};
	const cache = options.cache ?? {};
	const frontmatterLinks =
		bindingMode === 'bound'
			? [
					{
						key: 'ioto-linked-task',
						original: '[[任务-甲]]',
						link: '任务-甲',
					},
				]
			: bindingMode === 'invalid'
				? [
						{
							key: 'ioto-linked-task',
							original: '[[不存在]]',
							link: '不存在',
						},
					]
				: [];
	const sourceCache = { ...cache, frontmatterLinks };
	const files = options.files ?? [];
	const app = {
		vault: {
			configDir: '',
			getMarkdownFiles: () => files,
			read: async (file) => {
				calls.vaultRead.push(file.path);
				return file.path === targetFile.path ? taskContent : '';
			},
			process: async (file, fn) => {
				const before =
					file.path === targetFile.path ? taskContent : '';
				const after = fn(before);
				if (file.path === targetFile.path) {
					taskContent = after;
				}
				calls.vaultProcess.push({
					path: file.path,
					before,
					after,
				});
				calls.events.push('write');
				return after;
			},
			getAbstractFileByPath: (path) =>
				files.find((file) => file.path === path) ?? null,
			cachedRead: async () => '',
		},
		metadataCache: {
			getFileCache: (file) =>
				file.path === sourceFile.path ? sourceCache : {},
			getFirstLinkpathDest: (linkpath) =>
				bindingMode === 'bound' && linkpath === '任务-甲'
					? targetFile
					: null,
			fileToLinktext:
				options.fileToLinktext ?? ((file) => file.basename),
		},
		fileManager: {
			processFrontMatter: async (file, fn) => {
				calls.processFrontMatter.push(file.path);
				const frontmatter = {};
				fn(frontmatter);
				calls.frontmatterWrites.push({
					path: file.path,
					frontmatter: { ...frontmatter },
				});
				calls.events.push('bind');
			},
		},
		workspace: {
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
		targetFile,
		editor,
		calls,
		tasksRootPath,
		getTaskContent: () => taskContent,
	};
}

function makeContext(h, overrides = {}) {
	return {
		app: h.app,
		sourceFile: h.sourceFile,
		editor: h.editor,
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
		...overrides,
	};
}

async function pickFromModal(file) {
	await new Promise((resolve) => setTimeout(resolve, 0));
	const modal = fuzzyInstances[fuzzyInstances.length - 1];
	assert.ok(modal, '应已打开任务文件选择器');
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

test('resolveCursorHeading：缓存 headings 行号命中', () => {
	resetObservers();
	const editor = makeEditor(['## 标题'], 0);
	const app = {
		metadataCache: {
			getFileCache: () => ({ headings: [heading('标题', 0)] }),
		},
	};
	const target = resolveCursorHeading(
		app,
		new TFile('1-输入/源笔记.md'),
		editor,
	);
	assert.equal(target.heading, '标题');
	assert.equal(target.sanitized, '标题');
	assert.equal(target.line, 0);
	assert.equal(target.hasTrailingBlockId, false);
	assert.equal(target.trailingBlockId, null);
	assert.equal(target.duplicate, false);
});

test('resolveCursorHeading：行尾带 ^id 的标题清理并提取 ID', () => {
	resetObservers();
	const editor = makeEditor(['## 标题 ^abc-1'], 0);
	const app = {
		metadataCache: {
			getFileCache: () => ({
				headings: [heading('标题 ^abc-1', 0)],
			}),
		},
	};
	const target = resolveCursorHeading(
		app,
		new TFile('1-输入/源笔记.md'),
		editor,
	);
	assert.equal(target.heading, '标题');
	assert.equal(target.trailingBlockId, 'abc-1');
	assert.equal(target.hasTrailingBlockId, true);
});

test('resolveCursorHeading：缓存滞后时回退解析编辑器行', () => {
	resetObservers();
	const editor = makeEditor(['### 新标题'], 0);
	const app = { metadataCache: { getFileCache: () => ({}) } };
	const target = resolveCursorHeading(
		app,
		new TFile('1-输入/源笔记.md'),
		editor,
	);
	assert.equal(target.heading, '新标题');
	assert.equal(target.sanitized, '新标题');
});

test('resolveCursorHeading：代码块内的 # 不回退命中', () => {
	resetObservers();
	const editor = makeEditor(['# 代码内'], 0);
	const app = {
		metadataCache: {
			getFileCache: () => ({ sections: [section('code', 0, 2)] }),
		},
	};
	assert.equal(
		resolveCursorHeading(
			app,
			new TFile('1-输入/源笔记.md'),
			editor,
		),
		null,
	);
});

test('resolveCursorHeading：非标题行返回 null', () => {
	resetObservers();
	const editor = makeEditor(['普通段落'], 0);
	const app = { metadataCache: { getFileCache: () => ({}) } };
	assert.equal(
		resolveCursorHeading(
			app,
			new TFile('1-输入/源笔记.md'),
			editor,
		),
		null,
	);
});

test('resolveCursorHeading：清洗后为空仍返回目标但门控不可用', () => {
	resetObservers();
	const editor = makeEditor(['## !!!'], 0);
	const file = new TFile('1-输入/源笔记.md');
	const app = {
		metadataCache: {
			getFileCache: () => ({
				headings: [heading('!!!', 0)],
				sections: [section('heading', 0)],
			}),
		},
	};
	const target = resolveCursorHeading(app, file, editor);
	assert.equal(target.sanitized, '');
	assert.equal(resolveCursorNoteLinkKind(app, file, editor), null);
});

test('resolveCursorHeading：重复标题判定（缓存与回退）', () => {
	resetObservers();
	const file = new TFile('1-输入/源笔记.md');
	const cachedApp = {
		metadataCache: {
			getFileCache: () => ({
				headings: [heading('同名', 0), heading('同名', 2)],
			}),
		},
	};
	const cachedTarget = resolveCursorHeading(
		cachedApp,
		file,
		makeEditor(['## 同名', '', '## 同名'], 0),
	);
	assert.equal(cachedTarget.duplicate, true);

	const fallbackApp = {
		metadataCache: {
			getFileCache: () => ({
				headings: [heading('同名', 0)],
			}),
		},
	};
	const fallbackTarget = resolveCursorHeading(
		fallbackApp,
		file,
		makeEditor(['## 同名', '', '## 同名'], 2),
	);
	assert.equal(fallbackTarget.heading, '同名');
	assert.equal(fallbackTarget.duplicate, true);
});

test('resolveCursorBlock：段落 / 引用 / 代码 / 表格', () => {
	resetObservers();
	const file = new TFile('1-输入/源笔记.md');
	for (const type of ['paragraph', 'blockquote', 'code', 'table']) {
		const app = {
			metadataCache: {
				getFileCache: () => ({
					sections: [section(type, 0)],
				}),
			},
		};
		const block = resolveCursorBlock(
			app,
			file,
			makeEditor(['文本'], 0),
		);
		assert.equal(block.blockType, type);
		assert.equal(block.startLine, 0);
		assert.equal(block.endLine, 0);
		assert.equal(block.existingBlockId, null);
	}
});

test('resolveCursorBlock：嵌套列表取最内层 listItem', () => {
	resetObservers();
	const file = new TFile('1-输入/源笔记.md');
	const app = {
		metadataCache: {
			getFileCache: () => ({
				sections: [section('list', 0, 2)],
				listItems: [listItem(0, 2), listItem(1, 2), listItem(2, 2)],
			}),
		},
	};
	const editor = makeEditor(
		['- 外层', '  - 内层', '    - 更内层'],
		2,
	);
	const block = resolveCursorBlock(app, file, editor);
	assert.equal(block.startLine, 2);
	assert.equal(block.endLine, 2);
	assert.equal(block.blockType, 'list');

	editor.setCursor(1);
	const middle = resolveCursorBlock(app, file, editor);
	assert.equal(middle.startLine, 1);
	assert.equal(middle.endLine, 2);
});

test('resolveCursorBlock：空行 / yaml / 标题行不可用', () => {
	resetObservers();
	const file = new TFile('1-输入/源笔记.md');
	const blankApp = {
		metadataCache: {
			getFileCache: () => ({ sections: [section('paragraph', 0)] }),
		},
	};
	assert.equal(
		resolveCursorBlock(blankApp, file, makeEditor([''], 0)),
		null,
	);

	const yamlApp = {
		metadataCache: {
			getFileCache: () => ({ sections: [section('yaml', 0, 2)] }),
		},
	};
	assert.equal(
		resolveCursorBlock(
			yamlApp,
			file,
			makeEditor(['---', 'title: x', '---'], 1),
		),
		null,
	);

	const headingApp = {
		metadataCache: {
			getFileCache: () => ({
				sections: [section('heading', 0)],
				headings: [heading('标题', 0)],
			}),
		},
	};
	assert.equal(
		resolveCursorBlock(
			headingApp,
			file,
			makeEditor(['## 标题'], 0),
		),
		null,
	);
});

test('resolveCursorBlock：无缓存 section 时按连续非空行回退段落', () => {
	resetObservers();
	const file = new TFile('1-输入/源笔记.md');
	const app = { metadataCache: { getFileCache: () => ({}) } };
	const editor = makeEditor(
		['第一行', '第二行', '', '第三行'],
		0,
	);
	const block = resolveCursorBlock(app, file, editor);
	assert.equal(block.startLine, 0);
	assert.equal(block.endLine, 1);
	assert.equal(block.blockType, 'paragraph');
});

test('resolveCursorNoteLinkKind：标题行 / Block / 空行分类', () => {
	resetObservers();
	const file = new TFile('1-输入/源笔记.md');
	const app = {
		metadataCache: {
			getFileCache: () => ({
				headings: [heading('标题', 0)],
				sections: [section('heading', 0), section('paragraph', 2)],
			}),
		},
	};
	const editor = makeEditor(['## 标题', '', '段落'], 0);
	assert.equal(resolveCursorNoteLinkKind(app, file, editor), 'heading');
	editor.setCursor(2);
	assert.equal(resolveCursorNoteLinkKind(app, file, editor), 'block');
	editor.setCursor(1);
	assert.equal(resolveCursorNoteLinkKind(app, file, editor), null);
});

test('已有 ID 复用：metadataCache.blocks 命中不补写', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['段落'],
		cursorLine: 0,
		cache: {
			sections: [section('paragraph', 0)],
			blocks: {
				cached1: { id: 'cached1', position: pos(0) },
			},
		},
	});
	await executeNoteLinkCommand(
		'itc-create-task-from-block-link',
		makeContext(h),
	);
	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#\^cached1\]\]/);
});

test('已有 ID 复用：未保存缓冲行尾 ^id 命中不补写', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['段落 ^bufid'],
		cursorLine: 0,
		cache: {
			sections: [section('paragraph', 0)],
			blocks: {},
		},
	});
	await executeNoteLinkCommand(
		'itc-create-task-from-block-link',
		makeContext(h),
	);
	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#\^bufid\]\]/);
});

test('无 ID 补写：普通段落在行尾追加 ` ^id` 并直接使用新 ID', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题', '', '段落文本'],
		cursorLine: 2,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0), section('paragraph', 2)],
			blocks: {},
		},
	});
	await runNoteLinkAction('block', 'create-task', makeContext(h));

	assert.equal(h.editor.state.replaceCalls.length, 1);
	const call = h.editor.state.replaceCalls[0];
	const match = /^ \^([a-z0-9]{6})$/.exec(call.replacement);
	assert.ok(match, `应追加 6 位 base36 ID，实际：${call.replacement}`);
	const id = match[1];
	assert.deepEqual(call.from, { line: 2, ch: 4 });
	assert.equal(call.to, null);
	assert.equal(h.editor.state.lines[2], `段落文本 ^${id}`);
	assert.ok(
		noticeInstances.some((notice) => notice.message.includes(`^${id}`)),
	);
	assert.ok(h.getTaskContent().includes(`[[源笔记#^${id}]]`));
});

test('无 ID 补写：生成 ID 避开缓存与编辑器已有 ID', async () => {
	resetObservers();
	const originalRandom = Math.random;
	const seq = [
		0, 0, 0, 0, 0, 0, // 000000（编辑器已有）
		0, 0, 0, 0, 0, 0.03, // 000001
	];
	let index = 0;
	Math.random = () => seq[index++] ?? 0;
	try {
		const h = makeHarness({
			lines: ['段落', '', '另一个 ^000000'],
			cursorLine: 0,
			cache: {
				sections: [
					section('paragraph', 0),
					section('paragraph', 2),
				],
				blocks: {},
			},
		});
		await executeNoteLinkCommand(
			'itc-create-task-from-block-link',
			makeContext(h),
		);
		assert.equal(h.editor.state.replaceCalls.length, 1);
		assert.equal(
			h.editor.state.replaceCalls[0].replacement,
			' ^000001',
		);
		assert.match(h.getTaskContent(), /\[\[源笔记#\^000001\]\]/);
	} finally {
		Math.random = originalRandom;
	}
});

test('无 ID 补写：引用 / 代码 / 表格使用 \\n\\n^id 分隔', async () => {
	resetObservers();
	for (const type of ['blockquote', 'code', 'table']) {
		const h = makeHarness({
			lines: ['> 引用'],
			cursorLine: 0,
			cache: {
				sections: [section(type, 0)],
				blocks: {},
			},
		});
		await executeNoteLinkCommand(
			'itc-create-task-from-block-link',
			makeContext(h),
		);
		assert.equal(h.editor.state.replaceCalls.length, 1);
		assert.match(
			h.editor.state.replaceCalls[0].replacement,
			/^\n\n\^[a-z0-9]{6}$/,
		);
		assert.deepEqual(h.editor.state.replaceCalls[0].from, {
			line: 0,
			ch: '> 引用'.length,
		});
	}
});

test('appendBlockIdToEditor：单次 replaceRange 并提示', () => {
	resetObservers();
	const editor = makeEditor(['段落'], 0);
	appendBlockIdToEditor(editor, 0, 'paragraph', 'abc123');
	assert.equal(editor.state.replaceCalls.length, 1);
	assert.equal(editor.state.lines[0], '段落 ^abc123');
	assert.ok(
		noticeInstances.some((notice) => notice.message.includes('^abc123')),
	);
});

test('光标在标题行执行「基于 Block」命令：按标题链接路径且不补块 ID', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
	});
	await executeNoteLinkCommand(
		'itc-create-task-from-block-link',
		makeContext(h),
	);
	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#标题\]\]/);
});

test('重复标题：取消确认 → 零改动且不弹选择器', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		lines: ['## 重复', '', '## 重复'],
		cursorLine: 0,
		cache: {
			headings: [heading('重复', 0), heading('重复', 2)],
			sections: [section('heading', 0), section('heading', 2)],
			blocks: {},
		},
		binding: 'unbound',
		files,
	});
	files.push(h.targetFile);

	const pending = executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	await answerConfirm(false);
	await pending;

	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(fuzzyInstances.length, 0);
});

test('重复标题：确认 → 补写标题行 Block ID 并改用 Block 链接', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 重复', '', '## 重复'],
		cursorLine: 0,
		cache: {
			headings: [heading('重复', 0), heading('重复', 2)],
			sections: [section('heading', 0), section('heading', 2)],
			blocks: {},
		},
	});
	const pending = executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	await answerConfirm(true);
	await pending;

	assert.equal(h.editor.state.replaceCalls.length, 1);
	const idMatch = /^ \^([a-z0-9]{6})$/.exec(
		h.editor.state.replaceCalls[0].replacement,
	);
	assert.ok(idMatch);
	const id = idMatch[1];
	assert.equal(h.editor.state.lines[0], `## 重复 ^${id}`);
	assert.ok(h.getTaskContent().includes(`- [ ] [[源笔记#^${id}]]`));
	assert.equal(h.getTaskContent().includes('#重复]]'), false);
});

test('重复标题：标题行已有 ^id 时直接复用不重复补写', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 重复 ^hid', '', '## 重复'],
		cursorLine: 0,
		cache: {
			headings: [heading('重复', 0), heading('重复', 2)],
			sections: [section('heading', 0), section('heading', 2)],
			blocks: {},
		},
	});
	const pending = executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	await answerConfirm(true);
	await pending;

	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#\^hid\]\]/);
});

test('绑定分支：unbound → 选择器选中后绑定并继续创建任务', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
		binding: 'unbound',
		files,
	});
	files.push(h.targetFile);

	const pending = executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	await pickFromModal(h.targetFile);
	await pending;

	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#标题\]\]/);
	assert.ok(
		noticeInstances.some((notice) =>
			notice.message.includes(h.targetFile.basename),
		),
	);
});

test('绑定分支：unbound 取消 → 源笔记与任务文件零写入', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		lines: ['段落'],
		cursorLine: 0,
		cache: {
			sections: [section('paragraph', 0)],
			blocks: {},
		},
		binding: 'unbound',
		files,
	});
	files.push(h.targetFile);

	const pending = executeNoteLinkCommand(
		'itc-create-task-from-block-link',
		makeContext(h),
	);
	await pickFromModal(null);
	await pending;

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(h.editor.state.replaceCalls.length, 0);
});

test('绑定分支：unbound 且无可用任务文件 → 提示且零写入', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
		binding: 'unbound',
		files: [],
	});
	await executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	assert.equal(fuzzyInstances.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/No task file|没有可绑定的任务文件/.test(notice.message),
		),
	);
});

test('绑定分支：invalid → 提示重新绑定且零写入、不弹重复标题确认', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 重复', '', '## 重复'],
		cursorLine: 0,
		cache: {
			headings: [heading('重复', 0), heading('重复', 2)],
			sections: [section('heading', 0), section('heading', 2)],
			blocks: {},
		},
		binding: 'invalid',
	});
	await executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	assert.equal(buttonInstances.length, 0);
	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/unavailable|不可用/.test(notice.message),
		),
	);
});

test('链接文本：fileToLinktext 返回带路径时使用该 linktext', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
		fileToLinktext: () => '文件夹/源笔记',
	});
	await executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);
	assert.match(h.getTaskContent(), /- \[ \] \[\[文件夹\/源笔记#标题\]\]/);
});

test('条目模板：1 个提示变量自动用链接覆盖（含默认值）', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
	});
	await executeNoteLinkCommand(
		'itc-insert-entry-template-from-heading-link',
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
	assert.match(h.getTaskContent(), /- \[ \] 处理 \[\[源笔记#标题\]\]/);
	assert.equal(h.getTaskContent().includes('默认'), false);
});

test('条目模板：多变量弹窗不注入链接文本', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
	});
	const pending = executeNoteLinkCommand(
		'itc-insert-entry-template-from-heading-link',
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
	assert.match(h.getTaskContent(), /- \[ \] \//);
	assert.equal(h.getTaskContent().includes('源笔记#标题'), false);
});

test('条目模板：0 候选与未启用给出对应提示', async () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
	});
	await executeNoteLinkCommand(
		'itc-insert-entry-template-from-heading-link',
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

	await executeNoteLinkCommand(
		'itc-insert-entry-template-from-heading-link',
		makeContext(h),
	);
	assert.ok(
		noticeInstances.some((notice) =>
			/disabled or not configured|未启用或未配置/.test(
				notice.message,
			),
		),
	);
});

test('条目模板：动作占位符在写入后派发', async () => {
	resetObservers();
	const events = [];
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
		commands: {
			commands: { 'cmd.a': { id: 'cmd.a' } },
			executeCommandById(commandId) {
				events.push(`exec:${commandId}`);
				return true;
			},
		},
	});
	await executeNoteLinkCommand(
		'itc-insert-entry-template-from-heading-link',
		makeContext(h, {
			entryTemplateConfig: {
				enabled: true,
				templates: [
					{
						id: 't-action',
						name: '动作',
						content: '- [ ] {{topic}}\n{{command:cmd.a}}',
						projects: [],
					},
				],
			},
		}),
	);
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(events, ['exec:cmd.a']);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#标题\]\]/);
});

test('选区入口回归：空选区不提示失效绑定', async () => {
	resetObservers();
	const h = makeHarness({ binding: 'invalid' });
	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '   ',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	assert.equal(noticeInstances.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('选区入口回归：失效绑定提示且不写盘', async () => {
	resetObservers();
	const h = makeHarness({ binding: 'invalid' });
	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/unavailable|不可用/.test(notice.message),
		),
	);
});

test('选区入口回归：规范化文本写入绑定任务文件', async () => {
	resetObservers();
	const h = makeHarness();
	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '  选中   文本  ',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	assert.match(h.getTaskContent(), /- \[ \] 选中 文本/);
});

test('选区入口回归：条目模板 1 变量自动覆盖', async () => {
	resetObservers();
	const h = makeHarness();
	await runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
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
	});
	assert.match(h.getTaskContent(), /- \[ \] 处理 选中内容/);
});

test('右键菜单：标题行追加两项并触发对应命令 ID', () => {
	const menu = new Menu();
	const ids = [];
	appendNoteLinkMenuItems(menu, {
		kind: 'heading',
		onRun: (commandId) => ids.push(commandId),
	});
	assert.equal(menu.items.length, 2);
	assert.ok(menu.items[0].title.length > 0);
	assert.ok(menu.items[1].title.length > 0);
	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(ids, [
		'itc-create-task-from-heading-link',
		'itc-insert-entry-template-from-heading-link',
	]);
});

test('右键菜单：Block 内追加两项并触发对应命令 ID', () => {
	const menu = new Menu();
	const ids = [];
	appendNoteLinkMenuItems(menu, {
		kind: 'block',
		onRun: (commandId) => ids.push(commandId),
	});
	assert.equal(menu.items.length, 2);
	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(ids, [
		'itc-create-task-from-block-link',
		'itc-insert-entry-template-from-block-link',
	]);
});

test('右键菜单：未绑定时点击仍可执行并触发选择器绑定', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
		binding: 'unbound',
		files,
	});
	files.push(h.targetFile);

	const menu = new Menu();
	let pending = null;
	appendNoteLinkMenuItems(menu, {
		kind: 'heading',
		onRun: (commandId) => {
			pending = executeNoteLinkCommand(
				commandId,
				makeContext(h),
			);
		},
	});
	menu.items[0].click();
	await pickFromModal(h.targetFile);
	await pending;

	assert.equal(h.calls.processFrontMatter.length, 1);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#标题\]\]/);
});

test('右键菜单：空行不追加且任务笔记不可绑定', () => {
	resetObservers();
	const source = new TFile('1-输入/源笔记.md');
	const taskFile = new TFile('3-任务/项目A/任务-甲.md');
	const app = { metadataCache: { getFileCache: () => ({}) } };
	assert.equal(
		resolveCursorNoteLinkKind(app, source, makeEditor([''], 0)),
		null,
	);
	assert.equal(canBindLinkedTaskFile(taskFile, '3-任务'), false);
});

test('命令门控只读：定位与分类不产生任何写盘或补写', () => {
	resetObservers();
	const h = makeHarness({
		lines: ['## 标题', '', '段落'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0), section('paragraph', 2)],
			blocks: {},
		},
	});
	assert.equal(
		resolveCursorNoteLinkKind(h.app, h.sourceFile, h.editor),
		'heading',
	);
	h.editor.setCursor(2);
	assert.equal(
		resolveCursorNoteLinkKind(h.app, h.sourceFile, h.editor),
		'block',
	);
	assert.equal(h.editor.state.replaceCalls.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('选区入口：unbound → 选择器选中后绑定并继续创建任务', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({ binding: 'unbound', files });
	files.push(h.targetFile);

	const pending = runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '  选中   文本  ',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	await pickFromModal(h.targetFile);
	await pending;

	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.match(h.getTaskContent(), /- \[ \] 选中 文本/);
	assert.ok(
		noticeInstances.some((notice) =>
			notice.message.includes(h.targetFile.basename),
		),
	);
});

test('选区入口：unbound → 使用条目模板时先绑定再写模板结果', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({ binding: 'unbound', files });
	files.push(h.targetFile);

	const pending = runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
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
	});
	await pickFromModal(h.targetFile);
	await pending;

	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.match(h.getTaskContent(), /- \[ \] 处理 选中内容/);
});

test('选区入口：unbound 取消 → 源笔记与任务文件零写入', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({ binding: 'unbound', files });
	files.push(h.targetFile);

	const pending = runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	await pickFromModal(null);
	await pending;

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(noticeInstances.length, 0);
});

test('选区入口：unbound 且无可用任务文件 → 提示且零写入', async () => {
	resetObservers();
	const h = makeHarness({ binding: 'unbound', files: [] });
	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	assert.equal(fuzzyInstances.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.ok(
		noticeInstances.some((notice) =>
			/No task file|没有可绑定的任务文件/.test(notice.message),
		),
	);
});

test('编辑器右键选区项：点击走 executeLinkedTaskCommand 全链路并派发动作占位符', async () => {
	resetObservers();
	const events = [];
	const h = makeHarness({
		lines: ['## 标题', '', '段落'],
		cursorLine: 0,
		commands: {
			commands: { 'cmd.a': { id: 'cmd.a' } },
			executeCommandById(commandId) {
				events.push(`exec:${commandId}`);
				return true;
			},
		},
	});
	h.editor.getSelection = () => '  选中   内容  ';

	const menu = new Menu();
	const pending = [];
	appendLinkedTaskEditorMenuItems(menu, {
		app: h.app,
		file: h.sourceFile,
		editor: h.editor,
		tasksRootPath: h.tasksRootPath,
		handlers: {
			onRunSelection: (commandId, selection) => {
				pending.push(
					executeLinkedTaskCommand(
						commandId,
						makeContext(h, {
							selection,
							entryTemplateConfig: {
								enabled: true,
								templates: [
									{
										id: 't-action',
										name: '动作',
										content:
											'- [ ] {{topic}}\n{{command:cmd.a}}',
										projects: [],
									},
								],
							},
						}),
					),
				);
			},
			onRunNoteLink: () => {
				throw new Error('有选区时不应走标题 / 区块分支');
			},
		},
	});
	assert.equal(menu.items.length, 2);
	menu.items[1].click();
	await Promise.all(pending);
	await new Promise((resolve) => setTimeout(resolve, 20));

	assert.deepEqual(events, ['exec:cmd.a']);
	assert.match(h.getTaskContent(), /- \[ \] 选中 内容/);
});

// ---- 绑定任务流程优化（[[Plan-20261218-112024]]）----

const TARGET_PATH = '3-任务/项目A/任务-甲.md';
const SOURCE_PATH = '1-输入/源笔记.md';

function openTaskLeaf(path, parent) {
	return {
		parent,
		view: {
			getViewType: () => 'IOTOTask',
			file: { path },
		},
		getViewState: () => ({
			type: 'IOTOTask',
			state: { file: path },
		}),
	};
}

function openMarkdownLeaf(path, parent) {
	return {
		parent,
		view: {
			getViewType: () => 'markdown',
			file: { path },
		},
		getViewState: () => ({ type: 'markdown', state: { file: path } }),
	};
}

function fakeElement() {
	return {
		classes: [],
		children: [],
		addClass(cls) {
			this.classes.push(cls);
		},
		createSpan(options) {
			this.children.push({ cls: options?.cls, text: options?.text });
			return this;
		},
	};
}

function firstNoticeIndex(pattern) {
	return noticeInstances.findIndex((notice) =>
		pattern.test(notice.message),
	);
}

test('自动绑定：选区恰好 1 个打开任务视图 → 不弹选择器、绑定并写入任务', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '  选中   文本  ',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});

	assert.equal(fuzzyInstances.length, 0);
	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.equal(
		h.calls.frontmatterWrites[0].frontmatter['ioto-linked-task'],
		'[[任务-甲]]',
	);
	assert.match(h.getTaskContent(), /- \[ \] 选中 文本/);
	const autoIndex = firstNoticeIndex(/Auto-bound|自动绑定/);
	const createdIndex = firstNoticeIndex(/Created task|中创建任务/);
	assert.ok(autoIndex >= 0, '应出现自动绑定 Notice');
	assert.ok(
		noticeInstances[autoIndex].message.includes(h.targetFile.basename),
	);
	assert.ok(createdIndex > autoIndex, '自动绑定 Notice 应先于创建任务 Notice');
});

test('自动绑定：标题链接路径恰好 1 个打开任务视图 → 不弹选择器并写入链接任务', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		lines: ['## 标题'],
		cursorLine: 0,
		cache: {
			headings: [heading('标题', 0)],
			sections: [section('heading', 0)],
			blocks: {},
		},
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await executeNoteLinkCommand(
		'itc-create-task-from-heading-link',
		makeContext(h),
	);

	assert.equal(fuzzyInstances.length, 0);
	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.match(h.getTaskContent(), /- \[ \] \[\[源笔记#标题\]\]/);
	assert.ok(firstNoticeIndex(/Auto-bound|自动绑定/) >= 0);
});

test('自动绑定：Block 链接 + 条目模板 → 不弹选择器，补写块 ID 并写入模板结果', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		lines: ['段落'],
		cursorLine: 0,
		cache: {
			sections: [section('paragraph', 0)],
			blocks: {},
		},
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await executeNoteLinkCommand(
		'itc-insert-entry-template-from-block-link',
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

	assert.equal(fuzzyInstances.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 1);
	assert.equal(h.editor.state.replaceCalls.length, 1);
	assert.match(h.getTaskContent(), /- \[ \] 处理 \[\[源笔记#\^/);
	assert.ok(firstNoticeIndex(/Auto-bound|自动绑定/) >= 0);
});

test('自动绑定：同一任务文件在多个叶打开去重为 1 个 → 仍自动绑定', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [
			openTaskLeaf(TARGET_PATH, {}),
			openTaskLeaf(TARGET_PATH, {}),
		],
	});
	files.push(h.targetFile);

	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});

	assert.equal(fuzzyInstances.length, 0);
	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.match(h.getTaskContent(), /- \[ \] 内容/);
});

test('多视图：≥2 个打开任务视图 → 选择器置顶打开项并带徽标，取消零写入', async () => {
	resetObservers();
	const sameGroup = {};
	const otherGroup = {};
	const otherFile = new TFile('3-任务/项目A/任务-乙.md');
	const thirdFile = new TFile('3-任务/项目B/任务-丙.md');
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		activeLeaf: openMarkdownLeaf(SOURCE_PATH, sameGroup),
		openLeaves: [
			openTaskLeaf(TARGET_PATH, sameGroup),
			openTaskLeaf(otherFile.path, otherGroup),
		],
	});
	files.push(h.targetFile, otherFile, thirdFile);

	const pending = runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});
	await new Promise((resolve) => setTimeout(resolve, 0));
	const modal = fuzzyInstances[fuzzyInstances.length - 1];
	assert.ok(modal, '应已打开任务文件选择器');
	assert.deepEqual(
		modal.getItems().map((file) => file.path),
		[TARGET_PATH, otherFile.path, thirdFile.path],
	);

	const openEl = fakeElement();
	modal.renderSuggestion({ item: h.targetFile }, openEl);
	assert.deepEqual(openEl.classes, ['ioto-task-picker__item--open']);
	assert.equal(openEl.children[0]?.cls, 'ioto-task-picker__badge');

	const closedEl = fakeElement();
	modal.renderSuggestion({ item: thirdFile }, closedEl);
	assert.deepEqual(closedEl.classes, []);
	assert.equal(closedEl.children.length, 0);

	modal.close();
	await pending;
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
});

test('失效绑定：即使只打开一个任务视图 → 不自动绑定、不弹选择器、提示重新绑定', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'invalid',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await runCreateTaskFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});

	assert.equal(fuzzyInstances.length, 0);
	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.ok(firstNoticeIndex(/unavailable|不可用/) >= 0);
});

test('显式绑定：只打开 1 个任务视图仍弹选择器并标记，选中后才绑定', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	const pending = executeLinkedTaskCommand(
		'itc-bind-linked-task',
		makeContext(h),
	);
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(fuzzyInstances.length, 1);
	assert.equal(h.calls.processFrontMatter.length, 0, '未选择前不应自动绑定');
	const modal = fuzzyInstances[fuzzyInstances.length - 1];
	assert.deepEqual(
		modal.getItems().map((file) => file.path),
		[TARGET_PATH],
	);
	const el = fakeElement();
	modal.renderSuggestion({ item: h.targetFile }, el);
	assert.deepEqual(el.classes, ['ioto-task-picker__item--open']);
	modal.close();
	modal.onChooseItem(h.targetFile);
	await pending;

	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.ok(firstNoticeIndex(/Bound to task file|已绑定到任务文件/) >= 0);
});

test('显式绑定：已绑定到同一任务 → alreadyBound 提示且不重复写盘', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'bound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	const pending = executeLinkedTaskCommand(
		'itc-bind-linked-task',
		makeContext(h),
	);
	await pickFromModal(h.targetFile);
	await pending;

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.ok(
		firstNoticeIndex(/Already bound|当前已绑定到该任务文件/) >= 0,
	);
});

test('显式绑定：覆盖其他任务需二次确认，取消零写入、确认才写入绑定', async () => {
	resetObservers();
	const otherFile = new TFile('3-任务/项目A/任务-乙.md');
	const files = [];
	const h = makeHarness({ binding: 'bound', files });
	files.push(h.targetFile, otherFile);

	const cancelRun = executeLinkedTaskCommand(
		'itc-bind-linked-task',
		makeContext(h),
	);
	await pickFromModal(otherFile);
	await answerConfirm(false);
	await cancelRun;
	assert.equal(h.calls.processFrontMatter.length, 0);

	const confirmRun = executeLinkedTaskCommand(
		'itc-bind-linked-task',
		makeContext(h),
	);
	await pickFromModal(otherFile);
	await answerConfirm(true);
	await confirmRun;
	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.equal(
		h.calls.frontmatterWrites[0].frontmatter['ioto-linked-task'],
		'[[任务-乙]]',
	);
});

test('延迟落盘：自动绑定 + 条目模板未配置 → 零写入且无自动绑定 Notice', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: { enabled: false, templates: [] },
	});

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(firstNoticeIndex(/Auto-bound|自动绑定/), -1);
	assert.ok(
		firstNoticeIndex(/disabled or not configured|未启用或未配置/) >= 0,
	);
});

test('延迟落盘：自动绑定 + 无提示变量候选 → 零写入且无自动绑定 Notice', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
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
	});

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(firstNoticeIndex(/Auto-bound|自动绑定/), -1);
	assert.ok(firstNoticeIndex(/No entry template|没有带提示变量/) >= 0);
});

test('延迟落盘：自动绑定 + 模板选择弹窗取消 → 零写入且无自动绑定 Notice', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	const pending = runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
		entryTemplateConfig: {
			enabled: true,
			templates: [
				{
					id: 't1',
					name: '模板甲',
					content: '- [ ] {{topic}}',
					projects: [],
				},
				{
					id: 't2',
					name: '模板乙',
					content: '- [ ] {{topic2}}',
					projects: [],
				},
			],
		},
	});
	await new Promise((resolve) => setTimeout(resolve, 0));
	const modal = modalInstances[modalInstances.length - 1];
	assert.ok(modal, '应已打开模板选择弹窗');
	modal.close();
	await pending;

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(firstNoticeIndex(/Auto-bound|自动绑定/), -1);
});

test('延迟落盘：自动绑定 + 变量弹窗取消 → 零写入且无自动绑定 Notice', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	const pending = runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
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
	});
	await answerConfirm(false);
	await pending;

	assert.equal(h.calls.processFrontMatter.length, 0);
	assert.equal(h.calls.vaultProcess.length, 0);
	assert.equal(firstNoticeIndex(/Auto-bound|自动绑定/), -1);
});

test('延迟落盘：自动绑定 + 条目模板成功 → 先提交绑定再写任务', async () => {
	resetObservers();
	const files = [];
	const h = makeHarness({
		binding: 'unbound',
		files,
		openLeaves: [openTaskLeaf(TARGET_PATH)],
	});
	files.push(h.targetFile);

	await runInsertEntryTemplateFromLinkedSelection({
		app: h.app,
		sourceFile: h.sourceFile,
		selection: '选中内容',
		tasksRootPath: h.tasksRootPath,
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
	});

	assert.deepEqual(h.calls.events, ['bind', 'write']);
	assert.deepEqual(h.calls.processFrontMatter, [h.sourceFile.path]);
	assert.match(h.getTaskContent(), /- \[ \] 处理 选中内容/);
	const autoIndex = firstNoticeIndex(/Auto-bound|自动绑定/);
	const entryIndex = firstNoticeIndex(/Created task entry|中创建任务条目/);
	assert.ok(autoIndex >= 0);
	assert.ok(entryIndex > autoIndex);
});
