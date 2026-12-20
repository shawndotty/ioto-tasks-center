import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const projectEntry = readFileSync(
	new URL('../src/views/tasks-center/project-notes-entry.ts', import.meta.url),
	'utf8',
);
const taskLinksEntry = readFileSync(
	new URL('../src/views/tasks-center/task-links-entry.ts', import.meta.url),
	'utf8',
);

test('列表标题样式：单行省略，配合首别名展示', () => {
	const block = /\.ioto-tasks-center__task-links-item-title\s*\{([^}]*)\}/.exec(
		css,
	);
	assert.ok(block, '应存在 .ioto-tasks-center__task-links-item-title 规则');
	assert.match(block[1], /overflow:\s*hidden/);
	assert.match(block[1], /text-overflow:\s*ellipsis/);
	assert.match(block[1], /white-space:\s*nowrap/);
});

test('两个入口均启用 useNoteAliasTitle', () => {
	assert.match(projectEntry, /useNoteAliasTitle:\s*true/);
	assert.match(taskLinksEntry, /useNoteAliasTitle:\s*true/);
});
