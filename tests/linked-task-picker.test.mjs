import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// pickTaskFile 的模态时序回归（[[Plan-20261217-215243]] §五）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const { pickTaskFile } = await jiti.import(
	'../src/tasks-center/linked-task-actions.ts',
);

function lastPickerModal() {
	const modals = globalThis.__iotoFuzzyPickerInstances ?? [];
	assert.ok(modals.length > 0, '应已打开一个 FuzzySuggestModal');
	return modals[modals.length - 1];
}

function fakeApp() {
	return { vault: {}, workspace: {} };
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

test('pickTaskFile：核心先 close() 再 onChooseItem()，仍返回所选文件', async () => {
	const file = new TFile('3-任务/项目/任务-V261217.md');
	const pending = pickTaskFile(fakeApp(), [file]);
	const modal = lastPickerModal();
	// 模拟核心 FuzzySuggestModal.selectSuggestion：先关窗，再同步回调选中项。
	modal.close();
	modal.onChooseItem(file);
	assert.equal(await pending, file);
});

test('pickTaskFile：仅关窗（取消）返回 null', async () => {
	const file = new TFile('3-任务/项目/任务-V261217.md');
	const pending = pickTaskFile(fakeApp(), [file]);
	const modal = lastPickerModal();
	modal.close();
	assert.equal(await pending, null);
});

test('pickTaskFile：openPaths 命中项追加高亮类与「当前打开」徽标', async () => {
	const openFile = new TFile('3-任务/项目/打开.md');
	const otherFile = new TFile('3-任务/项目/其他.md');
	const openPaths = new Set([openFile.path]);
	const pending = pickTaskFile(fakeApp(), [openFile, otherFile], {
		openPaths,
	});
	const modal = lastPickerModal();
	modal.close();
	await pending;

	const openEl = fakeElement();
	modal.renderSuggestion({ item: openFile }, openEl);
	assert.deepEqual(openEl.classes, ['ioto-task-picker__item--open']);
	assert.equal(openEl.children.length, 1);
	assert.equal(openEl.children[0].cls, 'ioto-task-picker__badge');
	assert.match(
		openEl.children[0].text,
		/^(Currently open|当前打开|目前開啟)$/,
	);

	const otherEl = fakeElement();
	modal.renderSuggestion({ item: otherFile }, otherEl);
	assert.deepEqual(otherEl.classes, []);
	assert.equal(otherEl.children.length, 0);
});

test('pickTaskFile：未传 openPaths 时任何项都无徽标', async () => {
	const file = new TFile('3-任务/项目/任务-V261217.md');
	const pending = pickTaskFile(fakeApp(), [file]);
	const modal = lastPickerModal();
	modal.close();
	await pending;

	const el = fakeElement();
	modal.renderSuggestion({ item: file }, el);
	assert.deepEqual(el.classes, []);
	assert.equal(el.children.length, 0);
});
