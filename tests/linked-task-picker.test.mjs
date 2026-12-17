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
