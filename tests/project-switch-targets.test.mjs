import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { toProjectSwitchTargets } = await jiti.import(
	'../src/views/tasks-center/project-switch-targets.ts',
);

test('toProjectSwitchTargets: 空列表返回空数组', () => {
	assert.deepEqual(toProjectSwitchTargets([]), []);
});

test('toProjectSwitchTargets: 顺序保持且 key = label = project.name', () => {
	const projects = [{ name: 'Beta' }, { name: 'Alpha' }, { name: 'Gamma' }];
	assert.deepEqual(toProjectSwitchTargets(projects), [
		{ key: 'Beta', label: 'Beta' },
		{ key: 'Alpha', label: 'Alpha' },
		{ key: 'Gamma', label: 'Gamma' },
	]);
});
