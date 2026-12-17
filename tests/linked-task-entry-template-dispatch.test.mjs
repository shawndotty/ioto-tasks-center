import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 外部入口条目模板动作派发回归（[[Plan-20261217-223448]] §六）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const { dispatchEntryTemplateCommandsFromApp } = await jiti.import(
	'../src/views/ioto-task/task-entry-template-commands.ts',
);
const { runInsertEntryTemplateFromLinkedSelection } = await jiti.import(
	'../src/tasks-center/linked-task-actions.ts',
);

const noticeInstances = (globalThis.__iotoNoticeInstances ??= []);

const token = (kind, value) => ({
	kind,
	value,
	raw: `{{${kind}:${value}}}`,
});

function makeApp(options = {}) {
	const events = options.events ?? [];
	const registry = options.registry ?? {
		commands: {
			'cmd.a': { id: 'cmd.a' },
			'cmd.b': { id: 'cmd.b' },
			'ioto-settings:ioto-run-task': {
				id: 'ioto-settings:ioto-run-task',
			},
		},
		executeCommandById(commandId) {
			events.push(`exec:${commandId}`);
			return options.execResult ?? true;
		},
	};
	return {
		vault: { configDir: '' },
		commands: registry,
		hotkeyManager: options.hotkeyManager ?? {
			customKeys: {
				'ioto-settings:ioto-run-task': [
					{ modifiers: ['Alt'], key: '0' },
				],
			},
		},
		workspace: { iterateAllLeaves() {} },
	};
}

test('dispatchEntryTemplateCommandsFromApp：command token 直接派发且不落盘', async () => {
	noticeInstances.length = 0;
	const events = [];
	await dispatchEntryTemplateCommandsFromApp(makeApp({ events }), '模板甲', [
		token('command', 'cmd.a'),
	]);

	assert.deepEqual(events, ['exec:cmd.a']);
	assert.equal(noticeInstances.length, 0);
});

test('dispatchEntryTemplateCommandsFromApp：命令未注册 → commandNotReady Notice，不执行', async () => {
	noticeInstances.length = 0;
	const events = [];
	const app = makeApp({
		events,
		registry: {
			commands: {},
			executeCommandById() {
				events.push('exec');
				return true;
			},
		},
	});
	const originalNow = Date.now;
	const originalSetTimeout = window.setTimeout;
	let fakeNow = originalNow();
	Date.now = () => {
		fakeNow += 5000;
		return fakeNow;
	};
	window.setTimeout = (fn) => {
		fn();
		return 0;
	};
	try {
		await dispatchEntryTemplateCommandsFromApp(app, '模板甲', [
			token('command', 'cmd.missing'),
		]);
	} finally {
		Date.now = originalNow;
		window.setTimeout = originalSetTimeout;
	}

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{command:cmd\.missing\}\}/);
});

test('dispatchEntryTemplateCommandsFromApp：hotkey 命中键位表 → 派发目标命令', async () => {
	noticeInstances.length = 0;
	const events = [];
	await dispatchEntryTemplateCommandsFromApp(makeApp({ events }), '模板甲', [
		token('hotkey', 'Alt+0'),
	]);

	assert.deepEqual(events, ['exec:ioto-settings:ioto-run-task']);
	assert.equal(noticeInstances.length, 0);
});

test('dispatchEntryTemplateCommandsFromApp：hotkey 无绑定 → hotkeyNotFound Notice', async () => {
	noticeInstances.length = 0;
	const events = [];
	await dispatchEntryTemplateCommandsFromApp(makeApp({ events }), '模板甲', [
		token('hotkey', 'Alt+9'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{hotkey:Alt\+9\}\}/);
});

test('dispatchEntryTemplateCommandsFromApp：hotkey 歧义 → hotkeyAmbiguous Notice', async () => {
	noticeInstances.length = 0;
	const events = [];
	const app = makeApp({
		events,
		hotkeyManager: {
			customKeys: {
				'cmd.a': [{ modifiers: ['Alt'], key: '1' }],
				'cmd.b': [{ modifiers: ['Alt'], key: '1' }],
			},
		},
	});
	await dispatchEntryTemplateCommandsFromApp(app, '模板甲', [
		token('hotkey', 'Alt+1'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{hotkey:Alt\+1\}\}/);
});

test('dispatchEntryTemplateCommandsFromApp：wait 后执行 hotkey，异步且不阻塞返回', async () => {
	noticeInstances.length = 0;
	const events = [];
	const originalSetTimeout = window.setTimeout;
	const waits = [];
	window.setTimeout = (fn, ms) => {
		waits.push(ms);
		return originalSetTimeout(fn, ms);
	};
	try {
		const pending = dispatchEntryTemplateCommandsFromApp(
			makeApp({ events }),
			'模板甲',
			[token('wait', '1'), token('hotkey', 'Alt+0')],
		);
		events.push('after-call');
		await pending;
	} finally {
		window.setTimeout = originalSetTimeout;
	}

	assert.deepEqual(waits, [1]);
	assert.deepEqual(events, [
		'after-call',
		'exec:ioto-settings:ioto-run-task',
	]);
});

test('dispatchEntryTemplateCommandsFromApp：无焦点目标 → actionTargetMissing Notice 并停止后续动作', async () => {
	noticeInstances.length = 0;
	const events = [];
	await dispatchEntryTemplateCommandsFromApp(makeApp({ events }), '模板动作', [
		token('input', '不会执行'),
		token('command', 'cmd.a'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{input:不会执行\}\}/);
});

test('dispatchEntryTemplateCommandsFromApp：无焦点目标时 key 同样提示并停止', async () => {
	noticeInstances.length = 0;
	const events = [];
	await dispatchEntryTemplateCommandsFromApp(makeApp({ events }), '模板动作', [
		token('key', 'Enter'),
		token('command', 'cmd.a'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{key:Enter\}\}/);
});

function makeLinkedApp() {
	const targetFile = new TFile('3-任务/项目/任务-甲.md');
	const sourceFile = new TFile('1-输入/笔记-甲.md');
	const events = [];
	let targetContent = [
		'---',
		'Project: ["IOTO Task Center"]',
		'---',
		'# 任务-甲',
		'',
		'- [ ] 已有任务',
		'',
	].join('\n');
	const app = {
		vault: {
			configDir: '',
			async read(file) {
				return file === targetFile ? targetContent : '';
			},
			async process(file, fn) {
				if (file !== targetFile) {
					return '';
				}
				targetContent = fn(targetContent);
				return targetContent;
			},
			getAbstractFileByPath: () => null,
			cachedRead: async () => '',
		},
		metadataCache: {
			getFileCache(file) {
				if (file === sourceFile) {
					return {
						frontmatterLinks: [
							{
								key: 'ioto-linked-task',
								original: '[[任务-甲]]',
								link: '任务-甲',
							},
						],
					};
				}
				return {};
			},
			getFirstLinkpathDest(linkpath) {
				return linkpath === '任务-甲' ? targetFile : null;
			},
		},
		commands: {
			commands: {
				'ioto-settings:ioto-run-task': {
					id: 'ioto-settings:ioto-run-task',
				},
			},
			executeCommandById(commandId) {
				events.push(`exec:${commandId}`);
				return true;
			},
		},
		hotkeyManager: {
			customKeys: {
				'ioto-settings:ioto-run-task': [
					{ modifiers: ['Alt'], key: '0' },
				],
			},
		},
		workspace: { iterateAllLeaves() {} },
	};
	return {
		app,
		sourceFile,
		targetFile,
		events,
		getTargetContent: () => targetContent,
	};
}

test('runInsertEntryTemplateFromLinkedSelection：写盘后派发模板动作，不再出现 actionsSkipped 提示', async () => {
	noticeInstances.length = 0;
	const { app, sourceFile, events, getTargetContent } = makeLinkedApp();

	await runInsertEntryTemplateFromLinkedSelection({
		app,
		sourceFile,
		selection: '  选中   文本  ',
		tasksRootPath: '3-任务',
		entryTemplateConfig: {
			enabled: true,
			templates: [
				{
					id: 'tpl-test',
					name: 'Test',
					content:
						'- [ ] 测试条目 {{topic}}\n{{wait:1}}\n{{hotkey:Alt+0}}',
					projects: [],
				},
			],
		},
	});

	assert.match(getTargetContent(), /- \[ \] 测试条目 选中 文本/);
	await new Promise((resolve) => {
		setTimeout(resolve, 50);
	});
	assert.deepEqual(events, ['exec:ioto-settings:ioto-run-task']);
	const messages = noticeInstances.map((notice) => notice.message);
	assert.equal(
		messages.some((message) =>
			/动作占位符|動作佔位符|action placeholders/i.test(message),
		),
		false,
	);
});
