import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 卡片右键菜单的纯构造单测（[[Plan-20261104-060428]] §6.3）。
// 语言要在 import 之前定好：`t()` 现读 window.localStorage 的 language。
globalThis.window = globalThis;
globalThis.localStorage = {
	getItem: (key) => (key === 'language' ? 'en' : null),
};

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { buildCardContextMenu } = await jiti.import(
	'../src/views/ioto-task/render-card-context-menu.ts',
);

function createFakeMenu() {
	const items = [];
	const menu = {
		items,
		addItem(callback) {
			const item = {
				title: '',
				icon: null,
				disabled: false,
				click: null,
				setTitle(title) {
					item.title = title;
					return item;
				},
				setIcon(icon) {
					item.icon = icon;
					return item;
				},
				setDisabled(disabled) {
					item.disabled = disabled;
					return item;
				},
				onClick(handler) {
					item.click = handler;
					return item;
				},
			};
			callback(item);
			items.push(item);
			return menu;
		},
		addSeparator() {
			items.push({ separator: true });
			return menu;
		},
	};
	return menu;
}

const entriesOf = (menu) => menu.items.filter((entry) => !entry.separator);
const titlesOf = (menu) =>
	menu.items.map((entry) => (entry.separator ? '---' : entry.title));

function baseOptions(overrides = {}) {
	return {
		targets: [3],
		pinned: false,
		repeated: false,
		writable: true,
		onPin: () => {},
		onRepeat: () => {},
		onMarkDone: () => {},
		onDuplicate: () => {},
		onCreateTemplateFromEntry: () => {},
		canCreateTemplateFromEntry: () => true,
		onCreateFromDeliverable: () => {},
		onMoveToFile: () => {},
		onDelete: () => {},
		...overrides,
	};
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('单选（targets 长度 1）：七项文案，顺序含一条分隔线', () => {
	const menu = createFakeMenu();
	buildCardContextMenu(menu, baseOptions());

	assert.deepEqual(titlesOf(menu), [
		'Pin task',
		'Mark as repeat task',
		'---',
		'Duplicate task',
		'Create entry template from this task',
		'Create task from deliverable using entry template',
		'Move to…',
		'Delete task',
	]);
});

test('单选已固定 / 已重复：标题与图标翻转（二态不变）', () => {
	const menu = createFakeMenu();
	buildCardContextMenu(
		menu,
		baseOptions({ pinned: true, repeated: true }),
	);

	const entries = entriesOf(menu);
	assert.equal(entries[0].title, 'Unpin task');
	assert.equal(entries[0].icon, 'pin-off');
	assert.equal(entries[1].title, 'Unmark repeat task');
	assert.equal(entries[1].icon, 'repeat-2');
});

test('多选（targets 长度 3）：八项，批量项带条数，删除复用工具栏键', () => {
	const menu = createFakeMenu();
	buildCardContextMenu(menu, baseOptions({ targets: [3, 7, 11] }));

	assert.deepEqual(titlesOf(menu), [
		'Pin 3 tasks',
		'Mark 3 tasks as repeat',
		'Mark 3 tasks as done',
		'---',
		'Duplicate 3 tasks',
		'Create entry template from 3 tasks',
		'Create task from deliverable using entry template',
		'Move to… (3)',
		'Delete 3',
	]);
});

test('多选且已固定 / 已重复：批量取消文案', () => {
	const menu = createFakeMenu();
	buildCardContextMenu(
		menu,
		baseOptions({ targets: [3, 7], pinned: true, repeated: true }),
	);

	const entries = entriesOf(menu);
	assert.equal(entries[0].title, 'Unpin 2 tasks');
	assert.equal(entries[1].title, 'Unmark repeat for 2 tasks');
});

test('writable:false（单选）→ 其余项置灰，唯「基于此条目创建条目模板」不置灰', () => {
	const menu = createFakeMenu();
	buildCardContextMenu(menu, baseOptions({ writable: false }));

	const entries = entriesOf(menu);
	assert.equal(entries.length, 7);
	for (const entry of entries) {
		if (entry.title === 'Create entry template from this task') {
			assert.equal(entry.disabled, false, entry.title);
			continue;
		}
		assert.equal(entry.disabled, true, entry.title);
	}
});

test('新项置灰：回调缺省 或 门禁拒绝（孤立子任务）', () => {
	const menu1 = createFakeMenu();
	buildCardContextMenu(
		menu1,
		baseOptions({ onCreateTemplateFromEntry: undefined }),
	);
	const single = entriesOf(menu1).find(
		(entry) => entry.title === 'Create entry template from this task',
	);
	assert.equal(single.disabled, true);

	const menu2 = createFakeMenu();
	buildCardContextMenu(
		menu2,
		baseOptions({
			targets: [3, 7],
			canCreateTemplateFromEntry: () => false,
		}),
	);
	const many = entriesOf(menu2).find(
		(entry) => entry.title === 'Create entry template from 2 tasks',
	);
	assert.equal(many.disabled, true);
});

test('多选层级合法 → 不置灰；谓词缺省 → 不额外拦', () => {
	const menu1 = createFakeMenu();
	buildCardContextMenu(menu1, baseOptions({ targets: [3, 7] }));
	const legal = entriesOf(menu1).find(
		(entry) => entry.title === 'Create entry template from 2 tasks',
	);
	assert.equal(legal.disabled, false);

	const menu2 = createFakeMenu();
	buildCardContextMenu(
		menu2,
		baseOptions({
			targets: [3, 7],
			canCreateTemplateFromEntry: undefined,
		}),
	);
	const noPredicate = entriesOf(menu2).find(
		(entry) => entry.title === 'Create entry template from 2 tasks',
	);
	assert.equal(noPredicate.disabled, false);
});

test('点击回调收到完整 targets 数组；onPin / onRepeat 收到相反方向', async () => {
	const received = [];
	const menu = createFakeMenu();
	buildCardContextMenu(
		menu,
		baseOptions({
			targets: [3, 7, 11],
			pinned: true,
			repeated: false,
			onPin: (lines, pinned) => received.push(['pin', lines, pinned]),
			onRepeat: (lines, repeated) =>
				received.push(['repeat', lines, repeated]),
			onMarkDone: (lines) => received.push(['done', lines]),
			onDuplicate: (lines) => received.push(['duplicate', lines]),
			onCreateTemplateFromEntry: (lines) =>
				received.push(['createTemplate', lines]),
			onCreateFromDeliverable: (lines) =>
				received.push(['createFromDeliverable', lines]),
			onMoveToFile: (lines) => received.push(['move', lines]),
			onDelete: (lines) => received.push(['delete', lines]),
		}),
	);

	const entries = entriesOf(menu);
	entries[0].click();
	entries[1].click();
	entries[2].click();
	entries[3].click();
	entries[4].click();
	entries[5].click();
	entries[6].click();
	entries[7].click();

	assert.deepEqual(received, []);
	await wait(80);
	assert.deepEqual(received, [
		['pin', [3, 7, 11], false],
		['repeat', [3, 7, 11], true],
		['done', [3, 7, 11]],
		['duplicate', [3, 7, 11]],
		['createTemplate', [3, 7, 11]],
		['createFromDeliverable', [3, 7, 11]],
		['move', [3, 7, 11]],
		['delete', [3, 7, 11]],
	]);
});

test('基于交付物使用条目模板：回调缺省 / 多选 / 只读 均置灰', () => {
	const title = 'Create task from deliverable using entry template';
	const findItem = (menu) =>
		entriesOf(menu).find((entry) => entry.title === title);

	const missingMenu = createFakeMenu();
	buildCardContextMenu(
		missingMenu,
		baseOptions({ onCreateFromDeliverable: undefined }),
	);
	assert.equal(findItem(missingMenu).disabled, true);

	const manyMenu = createFakeMenu();
	buildCardContextMenu(manyMenu, baseOptions({ targets: [3, 7] }));
	assert.equal(findItem(manyMenu).disabled, true);

	const readonlyMenu = createFakeMenu();
	buildCardContextMenu(readonlyMenu, baseOptions({ writable: false }));
	assert.equal(findItem(readonlyMenu).disabled, true);

	const enabledMenu = createFakeMenu();
	buildCardContextMenu(enabledMenu, baseOptions());
	const item = findItem(enabledMenu);
	assert.equal(item.disabled, false);
	assert.equal(item.icon, 'list-plus');
});
