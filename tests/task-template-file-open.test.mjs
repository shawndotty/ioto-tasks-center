import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile, TFolder, Notice } = await jiti.import('./stubs/obsidian.mjs');
const { resolveTaskTemplateFile, closeSettingsModal, openTaskTemplateFile } =
	await jiti.import('../src/ui/settings-tab/task-template-file-open.ts');

function createApp({ files = [], setting, commands, openFile } = {}) {
	const fileMap = new Map(files.map((file) => [file.path, file]));
	const opened = [];
	const app = {
		vault: {
			getAbstractFileByPath: (path) => fileMap.get(path) ?? null,
		},
		workspace: {
			getLeaf: (newLeaf) => ({
				newLeaf,
				openFile: async (file, options) => {
					opened.push({ file, options });
					if (openFile) {
						await openFile(file, options);
					}
				},
			}),
		},
		commands: commands ?? {
			executeCommandById: () => true,
		},
	};
	if (setting !== undefined) {
		app.setting = setting;
	}
	return { app, opened };
}

function noticesSince(count) {
	return Notice.instances.slice(count);
}

test('命中 TFile：关闭设置弹窗并以阅读模式在新标签页打开', async () => {
	const file = new TFile('模板/任务.md');
	let closed = false;
	const { app, opened } = createApp({
		files: [file],
		setting: {
			close: () => {
				closed = true;
			},
		},
	});

	await openTaskTemplateFile(app, '模板/任务.md');

	assert.equal(closed, true);
	assert.equal(opened.length, 1);
	assert.equal(opened[0].file, file);
	assert.deepEqual(opened[0].options, {
		active: true,
		state: { mode: 'preview' },
	});
});

test('无 .md 后缀路径走补全候选命中', async () => {
	const file = new TFile('模板/任务.md');
	const { app, opened } = createApp({
		files: [file],
		setting: { close: () => {} },
	});

	assert.equal(resolveTaskTemplateFile(app, '模板/任务'), file);
	await openTaskTemplateFile(app, '模板/任务');
	assert.equal(opened.length, 1);
	assert.equal(opened[0].file, file);
});

test('路径不存在：产生含路径的 Notice 且不打开文件', async () => {
	const before = Notice.instances.length;
	const { app, opened } = createApp({
		setting: { close: () => {} },
	});

	await openTaskTemplateFile(app, '模板/不存在.md');

	const notices = noticesSince(before);
	assert.equal(notices.length, 1);
	assert.ok(notices[0].message.includes('模板/不存在.md'));
	assert.equal(opened.length, 0);
});

test('路径指向文件夹：产生含路径的 Notice 且不打开文件', async () => {
	const folder = new TFolder('模板');
	const before = Notice.instances.length;
	const { app, opened } = createApp({
		files: [folder],
		setting: { close: () => {} },
	});

	await openTaskTemplateFile(app, '模板');

	const notices = noticesSince(before);
	assert.equal(notices.length, 1);
	assert.ok(notices[0].message.includes('模板'));
	assert.equal(opened.length, 0);
});

test('setting.close 抛错：走命令兜底且不阻断打开', async () => {
	const file = new TFile('模板/任务.md');
	const executed = [];
	const { app, opened } = createApp({
		files: [file],
		setting: {
			close: () => {
				throw new Error('close failed');
			},
		},
		commands: {
			executeCommandById: (id) => {
				executed.push(id);
				return true;
			},
		},
	});

	await openTaskTemplateFile(app, '模板/任务.md');

	assert.deepEqual(executed, ['app:close-settings']);
	assert.equal(opened.length, 1);
});

test('setting.close 缺失：走命令兜底且不阻断打开', async () => {
	const file = new TFile('模板/任务.md');
	const executed = [];
	const { app, opened } = createApp({
		files: [file],
		commands: {
			executeCommandById: (id) => {
				executed.push(id);
				return true;
			},
		},
	});

	await openTaskTemplateFile(app, '模板/任务.md');

	assert.deepEqual(executed, ['app:close-settings']);
	assert.equal(opened.length, 1);
});

test('关闭设置弹窗命令抛错也不阻断打开', async () => {
	const file = new TFile('模板/任务.md');
	const { app, opened } = createApp({
		files: [file],
		commands: {
			executeCommandById: () => {
				throw new Error('command failed');
			},
		},
	});

	closeSettingsModal(app);
	await openTaskTemplateFile(app, '模板/任务.md');

	assert.equal(opened.length, 1);
});

test('openFile 抛错：产生 openFailed Notice 且不向外抛错', async () => {
	const file = new TFile('模板/任务.md');
	const before = Notice.instances.length;
	const { app } = createApp({
		files: [file],
		setting: { close: () => {} },
		openFile: () => {
			throw new Error('open failed');
		},
	});

	await assert.doesNotReject(
		openTaskTemplateFile(app, '模板/任务.md'),
	);

	const notices = noticesSince(before);
	assert.equal(notices.length, 1);
	assert.ok(notices[0].message.includes('模板/任务.md'));
});
