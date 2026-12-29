import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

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

const {
	buildNoteContextMenu,
	readNotePriority,
	readNoteStarred,
	shouldShowNoteContextMenu,
} = await jiti.import('../src/views/ioto-task/task-view-note-context-menu.ts');

function createFakeMenu(options = {}) {
	const items = [];
	const menu = {
		items,
		addItem(callback) {
			const item = {
				title: '',
				icon: null,
				disabled: false,
				submenu: null,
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

			if (!options.withoutSubmenu) {
				item.setSubmenu = () => {
					item.submenu = createFakeMenu(options);
					return item.submenu;
				};
			}

			callback(item);
			items.push({ title: item.title, item });
			return menu;
		},
		addSeparator() {
			items.push({ separator: true });
			return menu;
		},
	};

	return menu;
}

function entriesOf(menu) {
	return menu.items.filter((entry) => !entry.separator);
}

function titlesOf(menu) {
	return menu.items.map((entry) => (entry.separator ? '---' : entry.title));
}

function entryByTitle(menu, title) {
	const entry = entriesOf(menu).find((item) => item.title === title);
	assert.ok(entry, `missing menu entry: ${title}`);
	return entry;
}

function baseOptions(overrides = {}) {
	return {
		starred: false,
		priority: null,
		appearanceStyle: 'glass',
		canDelete: true,
		hasSections: true,
		hasContinuations: true,
		onShowLinks: () => {},
		onSetPriority: () => {},
		onClearPriority: () => {},
		onToggleStarred: () => {},
		onToggleAllSections: () => {},
		onToggleAllContinuations: () => {},
		exporting: false,
		canInsertEntryTemplate: true,
		canMarkAllTasksDone: true,
		canMoveToProject: true,
		onMoveToProject: () => {},
		onExportImage: () => {},
		onCopyImage: () => {},
		onInsertEntryTemplate: () => {},
		onMarkAllTasksDone: () => {},
		onSearchTasks: () => {},
		onSetAppearanceStyle: () => {},
		onDelete: () => {},
		...overrides,
	};
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- 菜单构造（19 条） ----

test('未标记、无优先级：顶层 13 项 + 5 分隔线（含折叠组、视图动作组与主题组）', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions());

	const entries = entriesOf(menu);
	assert.equal(entries.length, 13);
	assert.equal(menu.items.filter((entry) => entry.separator).length, 5);
	assert.deepEqual(
		entries.map((entry) => entry.title),
		[
			'View related links',
			'Priority',
			'Mark as core task',
			'Collapse / expand all sections',
			'Collapse / expand all continuations',
			'Export as image',
			'Copy as image',
			'Insert entry template',
			'Mark all tasks as done',
			'Move note to another project',
			'Search tasks',
			'Task view & priority matrix theme: Glass',
			'Delete current task note',
		],
	);
});

test('已设优先级：标题带当前值，子菜单含取消项与 4 档', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ priority: 2 }));

	const priorityEntry = entryByTitle(menu, 'Priority: P2');
	assert.deepEqual(titlesOf(priorityEntry.item.submenu), [
		'Clear priority',
		'---',
		'P0',
		'P1',
		'P2 (current)',
		'P3',
	]);
});

test('未设优先级：子菜单没有取消项，只剩 4 档', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ priority: null }));

	const submenu = entryByTitle(menu, 'Priority').item.submenu;
	assert.deepEqual(titlesOf(submenu), ['P0', 'P1', 'P2', 'P3']);
});

test('核心任务二态：标题与图标随状态翻转', () => {
	const starred = createFakeMenu();
	buildNoteContextMenu(starred, baseOptions({ starred: true }));
	const starredEntry = entryByTitle(starred, 'Clear core task mark');
	assert.equal(starredEntry.item.icon, 'star-off');

	const plain = createFakeMenu();
	buildNoteContextMenu(plain, baseOptions({ starred: false }));
	const plainEntry = entryByTitle(plain, 'Mark as core task');
	assert.equal(plainEntry.item.icon, 'star');
});

test('删除项按 canDelete 置灰', () => {
	const blocked = createFakeMenu();
	buildNoteContextMenu(blocked, baseOptions({ canDelete: false }));
	assert.equal(
		entryByTitle(blocked, 'Delete current task note').item.disabled,
		true,
	);

	const allowed = createFakeMenu();
	buildNoteContextMenu(allowed, baseOptions({ canDelete: true }));
	assert.equal(
		entryByTitle(allowed, 'Delete current task note').item.disabled,
		false,
	);
});

test('无 setSubmenu 且无优先级：标题项禁用 + 平铺 8 档', () => {
	const menu = createFakeMenu({ withoutSubmenu: true });
	buildNoteContextMenu(menu, baseOptions({ priority: null }));

	const entries = entriesOf(menu);
	assert.equal(entries.length, 25);
	assert.equal(menu.items.filter((entry) => entry.separator).length, 5);
	assert.deepEqual(
		entries.map((entry) => entry.title),
		[
			'View related links',
			'Priority',
			'P0',
			'P1',
			'P2',
			'P3',
			'Mark as core task',
			'Collapse / expand all sections',
			'Collapse / expand all continuations',
			'Export as image',
			'Copy as image',
			'Insert entry template',
			'Mark all tasks as done',
			'Move note to another project',
			'Search tasks',
			'Task view & priority matrix theme: Glass',
			'Glass (current)',
			'Modern',
			'Simple',
			'Card (classic)',
			'Morandi (low-glare)',
			'Sage (fresh green)',
			'Nebula (night indigo)',
			'DeepSeek (Horizon Blue)',
			'Delete current task note',
		],
	);
	assert.equal(entries[1].item.disabled, true);
});

test('无 setSubmenu 且已设优先级：平铺取消项与 8 档', () => {
	const menu = createFakeMenu({ withoutSubmenu: true });
	buildNoteContextMenu(menu, baseOptions({ priority: 2 }));

	const entries = entriesOf(menu);
	assert.equal(entries.length, 26);
	assert.equal(menu.items.filter((entry) => entry.separator).length, 6);
	assert.deepEqual(
		entries.map((entry) => entry.title),
		[
			'View related links',
			'Priority: P2',
			'Clear priority',
			'P0',
			'P1',
			'P2 (current)',
			'P3',
			'Mark as core task',
			'Collapse / expand all sections',
			'Collapse / expand all continuations',
			'Export as image',
			'Copy as image',
			'Insert entry template',
			'Mark all tasks as done',
			'Move note to another project',
			'Search tasks',
			'Task view & priority matrix theme: Glass',
			'Glass (current)',
			'Modern',
			'Simple',
			'Card (classic)',
			'Morandi (low-glare)',
			'Sage (fresh green)',
			'Nebula (night indigo)',
			'DeepSeek (Horizon Blue)',
			'Delete current task note',
		],
	);
	assert.equal(entries[1].item.disabled, true);
});

test('点击「显示相关链接」：回调恰好一次（延迟执行）', async () => {
	let calls = 0;
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ onShowLinks: () => (calls += 1) }));

	entryByTitle(menu, 'View related links').item.click();
	assert.equal(calls, 0);
	await wait(80);
	assert.equal(calls, 1);
});

test('点击核心项与删除项：各自回调恰好一次', async () => {
	let starred = 0;
	let deleted = 0;
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({
			onToggleStarred: () => (starred += 1),
			onDelete: () => (deleted += 1),
		}),
	);

	entryByTitle(menu, 'Mark as core task').item.click();
	entryByTitle(menu, 'Delete current task note').item.click();
	await wait(80);
	assert.equal(starred, 1);
	assert.equal(deleted, 1);
});

test('子菜单点 P2：onSetPriority 收到 2，onClearPriority 不被调用', async () => {
	const received = [];
	let cleared = 0;
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({
			priority: 2,
			onSetPriority: (value) => received.push(value),
			onClearPriority: () => (cleared += 1),
		}),
	);

	const submenu = entryByTitle(menu, 'Priority: P2').item.submenu;
	const current = entriesOf(submenu).find(
		(entry) => entry.title === 'P2 (current)',
	);
	current.item.click();
	await wait(80);
	assert.deepEqual(received, [2]);
	assert.equal(cleared, 0);
});

test('无续写区：只隐藏续写项，Section 项仍在', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ hasContinuations: false }));

	const titles = entriesOf(menu).map((entry) => entry.title);
	assert.equal(titles.length, 12);
	assert.equal(menu.items.filter((entry) => entry.separator).length, 5);
	assert.ok(!titles.includes('Collapse / expand all continuations'));
	assert.ok(titles.includes('Collapse / expand all sections'));
});

test('无 Section：只隐藏 Section 项，续写项仍在', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ hasSections: false }));

	const titles = entriesOf(menu).map((entry) => entry.title);
	assert.equal(titles.length, 12);
	assert.equal(menu.items.filter((entry) => entry.separator).length, 5);
	assert.ok(!titles.includes('Collapse / expand all sections'));
	assert.ok(titles.includes('Collapse / expand all continuations'));
});

test('两者都不可用：折叠组整组消失、视图动作组与主题组仍在（11 项 + 4 分隔线）', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({ hasSections: false, hasContinuations: false }),
	);

	assert.deepEqual(titlesOf(menu), [
		'View related links',
		'---',
		'Priority',
		'Mark as core task',
		'---',
		'Export as image',
		'Copy as image',
		'Insert entry template',
		'Mark all tasks as done',
		'Move note to another project',
		'Search tasks',
		'---',
		'Task view & priority matrix theme: Glass',
		'---',
		'Delete current task note',
	]);
});

test('点击折叠组两项：各自回调恰好一次（延迟执行）', async () => {
	let sections = 0;
	let continuations = 0;
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({
			onToggleAllSections: () => (sections += 1),
			onToggleAllContinuations: () => (continuations += 1),
		}),
	);

	entryByTitle(menu, 'Collapse / expand all sections').item.click();
	entryByTitle(menu, 'Collapse / expand all continuations').item.click();
	assert.equal(sections, 0);
	assert.equal(continuations, 0);
	await wait(80);
	assert.equal(sections, 1);
	assert.equal(continuations, 1);
});

test('折叠组后紧跟视图动作组：折叠组夹在核心任务与视图动作之间，删除恒居末位', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions());

	const titles = titlesOf(menu);
	const coreIndex = titles.indexOf('Mark as core task');
	const sectionsIndex = titles.indexOf('Collapse / expand all sections');
	const continuationsIndex = titles.indexOf(
		'Collapse / expand all continuations',
	);
	const exportIndex = titles.indexOf('Export as image');
	const searchIndex = titles.indexOf('Search tasks');
	const deleteIndex = titles.indexOf('Delete current task note');

	assert.equal(sectionsIndex, coreIndex + 2);
	assert.equal(continuationsIndex, sectionsIndex + 1);
	assert.equal(titles[sectionsIndex - 1], '---');
	// 折叠组与视图动作组之间仍是**一条**分隔线
	assert.equal(exportIndex, continuationsIndex + 2);
	assert.equal(titles[continuationsIndex + 1], '---');
	// 主题组夹在「搜索任务」与删除之间（上下各一条分隔线）
	assert.equal(titles[searchIndex + 1], '---');
	assert.equal(titles[searchIndex + 2], 'Task view & priority matrix theme: Glass');
	assert.equal(deleteIndex, searchIndex + 4);
});

// ---- 视图动作组（7 条，[[Plan-20261103-155712]] C4） ----

test('N1 视图动作组：六项相邻，顺序为导图→复制→插入模板→标记全部→移动→搜索，上下各一条分隔线', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions());

	const titles = titlesOf(menu);
	const exportIndex = titles.indexOf('Export as image');
	assert.deepEqual(titles.slice(exportIndex - 1, exportIndex + 7), [
		'---',
		'Export as image',
		'Copy as image',
		'Insert entry template',
		'Mark all tasks as done',
		'Move note to another project',
		'Search tasks',
		'---',
	]);
});

test('N2 视图动作组：图标分别为 image-down / clipboard-copy / layout-template / check / folder-input / search', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions());

	assert.equal(entryByTitle(menu, 'Export as image').item.icon, 'image-down');
	assert.equal(entryByTitle(menu, 'Copy as image').item.icon, 'clipboard-copy');
	assert.equal(
		entryByTitle(menu, 'Insert entry template').item.icon,
		'layout-template',
	);
	assert.equal(
		entryByTitle(menu, 'Mark all tasks as done').item.icon,
		'check',
	);
	assert.equal(
		entryByTitle(menu, 'Move note to another project').item.icon,
		'folder-input',
	);
	assert.equal(entryByTitle(menu, 'Search tasks').item.icon, 'search');
	assert.equal(entryByTitle(menu, 'Task view & priority matrix theme: Glass').item.icon, 'palette');
});

test('N3 canInsertEntryTemplate=false：插入项隐藏，其余三项仍在且只有一条前置分隔线', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ canInsertEntryTemplate: false }));

	const titles = entriesOf(menu).map((entry) => entry.title);
	assert.ok(!titles.includes('Insert entry template'));
	assert.ok(titles.includes('Export as image'));
	assert.ok(titles.includes('Copy as image'));
	// 两个门禁互不影响：插入模板不可用不影响「标记全部」照常出现
	assert.ok(titles.includes('Mark all tasks as done'));
	assert.ok(titles.includes('Search tasks'));

	const rawTitles = titlesOf(menu);
	const exportIndex = rawTitles.indexOf('Export as image');
	assert.equal(rawTitles[exportIndex - 1], '---');
	// 不产生连续分隔线
	for (let i = 1; i < rawTitles.length; i += 1) {
		assert.ok(
			!(rawTitles[i] === '---' && rawTitles[i - 1] === '---'),
			`consecutive separators at ${i}`,
		);
	}
});

test('N4 exporting 置灰：导出 / 复制随 exporting 翻转，插入 / 标记全部 / 搜索恒可点', () => {
	const busy = createFakeMenu();
	buildNoteContextMenu(busy, baseOptions({ exporting: true }));
	assert.equal(entryByTitle(busy, 'Export as image').item.disabled, true);
	assert.equal(entryByTitle(busy, 'Copy as image').item.disabled, true);
	assert.equal(entryByTitle(busy, 'Insert entry template').item.disabled, false);
	assert.equal(entryByTitle(busy, 'Mark all tasks as done').item.disabled, false);
	assert.equal(entryByTitle(busy, 'Search tasks').item.disabled, false);
	// 主题组与 exporting 无关（本菜单唯一的无条件项）
	assert.equal(entryByTitle(busy, 'Task view & priority matrix theme: Glass').item.disabled, false);

	const idle = createFakeMenu();
	buildNoteContextMenu(idle, baseOptions({ exporting: false }));
	for (const title of [
		'Export as image',
		'Copy as image',
		'Insert entry template',
		'Mark all tasks as done',
		'Move note to another project',
		'Search tasks',
		'Task view & priority matrix theme: Glass',
	]) {
		assert.equal(entryByTitle(idle, title).item.disabled, false, title);
	}
});

test('N5 点击视图动作六项：各自回调恰好一次（延迟执行）', async () => {
	const calls = {
		exportImage: 0,
		copyImage: 0,
		insertTemplate: 0,
		markAll: 0,
		moveToProject: 0,
		search: 0,
	};
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({
			onExportImage: () => (calls.exportImage += 1),
			onCopyImage: () => (calls.copyImage += 1),
			onInsertEntryTemplate: () => (calls.insertTemplate += 1),
			onMarkAllTasksDone: () => (calls.markAll += 1),
			onMoveToProject: () => (calls.moveToProject += 1),
			onSearchTasks: () => (calls.search += 1),
		}),
	);

	entryByTitle(menu, 'Export as image').item.click();
	entryByTitle(menu, 'Copy as image').item.click();
	entryByTitle(menu, 'Insert entry template').item.click();
	entryByTitle(menu, 'Mark all tasks as done').item.click();
	entryByTitle(menu, 'Move note to another project').item.click();
	entryByTitle(menu, 'Search tasks').item.click();
	assert.deepEqual(calls, {
		exportImage: 0,
		copyImage: 0,
		insertTemplate: 0,
		markAll: 0,
		moveToProject: 0,
		search: 0,
	});
	await wait(80);
	assert.deepEqual(calls, {
		exportImage: 1,
		copyImage: 1,
		insertTemplate: 1,
		markAll: 1,
		moveToProject: 1,
		search: 1,
	});
});

test('N6 canMarkAllTasksDone=false：标记全部项隐藏，其余项与分隔线不受影响', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ canMarkAllTasksDone: false }));

	const rawTitles = titlesOf(menu);
	assert.ok(!rawTitles.includes('Mark all tasks as done'));
	assert.ok(rawTitles.includes('Insert entry template'));
	assert.ok(rawTitles.includes('Search tasks'));
	// 不产生连续分隔线（照抄 N3 的写法）
	for (let i = 1; i < rawTitles.length; i += 1) {
		assert.ok(
			!(rawTitles[i] === '---' && rawTitles[i - 1] === '---'),
			`consecutive separators at ${i}`,
		);
	}
});

test('N7 位置约束：新项紧跟插入模板，「搜索任务」仍压视图动作组尾', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions());

	const titles = entriesOf(menu).map((entry) => entry.title);
	const insertIndex = titles.indexOf('Insert entry template');
	assert.equal(titles.indexOf('Mark all tasks as done'), insertIndex + 1);
	assert.equal(titles.indexOf('Move note to another project'), insertIndex + 2);
	assert.equal(titles.indexOf('Search tasks'), insertIndex + 3);
	// 两个写盘项都必须排在「删除当前任务」之前（搜索压尾规则的实质）；
	// 搜索之后只剩主题组（只写插件设置）与删除，末项仍是删除。
	const rawTitles = titlesOf(menu);
	const searchIndex = rawTitles.indexOf('Search tasks');
	assert.equal(rawTitles[searchIndex + 1], '---');
	assert.equal(rawTitles[searchIndex + 2], 'Task view & priority matrix theme: Glass');
	assert.equal(rawTitles[rawTitles.length - 1], 'Delete current task note');
});

test('N8 canMoveToProject=false：移动项置灰而非隐藏，删除仍居末位', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ canMoveToProject: false }));

	const rawTitles = titlesOf(menu);
	assert.ok(rawTitles.includes('Move note to another project'));
	assert.equal(
		entryByTitle(menu, 'Move note to another project').item.disabled,
		true,
	);
	assert.equal(rawTitles[rawTitles.length - 1], 'Delete current task note');
	for (let i = 1; i < rawTitles.length; i += 1) {
		assert.ok(
			!(rawTitles[i] === '---' && rawTitles[i - 1] === '---'),
			`consecutive separators at ${i}`,
		);
	}
});

// ---- 主题组（4 条，[[Plan-20261104-130657]] §5.4） ----

test('T1 主题子菜单：8 档顺序与设置页一致，当前档带 (current) 后缀', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(menu, baseOptions({ appearanceStyle: 'morandi' }));

	const themeEntry = entryByTitle(
		menu,
		'Task view & priority matrix theme: Morandi (low-glare)',
	);
	assert.equal(themeEntry.item.icon, 'palette');
	assert.deepEqual(titlesOf(themeEntry.item.submenu), [
		'Glass',
		'Modern',
		'Simple',
		'Card (classic)',
		'Morandi (low-glare) (current)',
		'Sage (fresh green)',
		'Nebula (night indigo)',
		'DeepSeek (Horizon Blue)',
	]);
});

test('T2 点击主题档位：回调收到对应值恰好一次（延迟执行），当前档也照常触发', async () => {
	const received = [];
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({
			appearanceStyle: 'glass',
			onSetAppearanceStyle: (style) => received.push(style),
		}),
	);

	const submenu = entryByTitle(menu, 'Task view & priority matrix theme: Glass').item.submenu;
	entryByTitle(submenu, 'Morandi (low-glare)').item.click();
	entryByTitle(submenu, 'Sage (fresh green)').item.click();
	entryByTitle(submenu, 'Nebula (night indigo)').item.click();
	entryByTitle(submenu, 'DeepSeek (Horizon Blue)').item.click();
	entryByTitle(submenu, 'Glass (current)').item.click();
	assert.deepEqual(received, []);
	await wait(80);
	assert.deepEqual(received, ['morandi', 'sage', 'nebula', 'deepseek', 'glass']);
});

test('T3 无 setSubmenu：父项禁用 + 8 档就地平铺，删除仍居末位', () => {
	const menu = createFakeMenu({ withoutSubmenu: true });
	buildNoteContextMenu(menu, baseOptions());

	const rawTitles = titlesOf(menu);
	const themeIndex = rawTitles.indexOf('Task view & priority matrix theme: Glass');
	assert.equal(
		entryByTitle(menu, 'Task view & priority matrix theme: Glass').item.disabled,
		true,
	);
	assert.equal(rawTitles[themeIndex - 1], '---');
	assert.deepEqual(rawTitles.slice(themeIndex + 1, themeIndex + 9), [
		'Glass (current)',
		'Modern',
		'Simple',
		'Card (classic)',
		'Morandi (low-glare)',
		'Sage (fresh green)',
		'Nebula (night indigo)',
		'DeepSeek (Horizon Blue)',
	]);
	assert.equal(rawTitles[themeIndex + 9], '---');
	assert.equal(rawTitles[rawTitles.length - 1], 'Delete current task note');
});

test('T4 无条件性：全部门禁关闭 + 导出中 → 主题组与 8 档仍在且可点', () => {
	const menu = createFakeMenu();
	buildNoteContextMenu(
		menu,
		baseOptions({
			hasSections: false,
			hasContinuations: false,
			canInsertEntryTemplate: false,
			canMarkAllTasksDone: false,
			exporting: true,
			canDelete: false,
		}),
	);

	const themeEntry = entryByTitle(menu, 'Task view & priority matrix theme: Glass');
	assert.equal(themeEntry.item.disabled, false);
	const styles = entriesOf(themeEntry.item.submenu);
	assert.equal(styles.length, 8);
	for (const entry of styles) {
		assert.equal(entry.item.disabled, false, entry.title);
	}
});

// ---- 命中判定（2 条） ----

function fakeTarget(matchedSelectors) {
	const matched = new Set(matchedSelectors);
	return { closest: (selector) => (matched.has(selector) ? {} : null) };
}

test('卡片 / 交互控件 / 浮层内的右键不弹笔记菜单', () => {
	const cardSelector = '.ioto-task-view__card';
	const cases = [
		[cardSelector],
		[cardSelector, '.card-editor'],
		['button, a, input, textarea, select'],
		['[contenteditable]'],
		['.ioto-quick-panel'],
		['.menu'],
	];
	for (const selectors of cases) {
		assert.equal(
			shouldShowNoteContextMenu(fakeTarget(selectors)),
			false,
			`selectors: ${selectors.join(',')}`,
		);
	}
});

test('空白与节标题 / 节正文可命中；null 目标不命中', () => {
	assert.equal(
		shouldShowNoteContextMenu(
			fakeTarget(['.ioto-task-view__scroll']),
		),
		true,
	);
	assert.equal(
		shouldShowNoteContextMenu(
			fakeTarget(['.ioto-task-view__section-body']),
		),
		true,
	);
	assert.equal(
		shouldShowNoteContextMenu(
			fakeTarget(['.ioto-task-view__section-header']),
		),
		true,
	);
	assert.equal(shouldShowNoteContextMenu(null), false);
});

// ---- 快照读取（2 条） ----

test('readNotePriority：只认 0-3 的整数', () => {
	assert.equal(readNotePriority('---\nPriority: 2\n---\n'), 2);
	assert.equal(readNotePriority('---\nPriority: "3"\n---\n'), 3);
	assert.equal(readNotePriority('---\nPriority: 9\n---\n'), null);
	assert.equal(readNotePriority('---\nPriority: x\n---\n'), null);
	assert.equal(readNotePriority('---\nProject: A\n---\n'), null);
	assert.equal(readNotePriority('---\nPriority:\n---\n'), null);
});

test('readNoteStarred：显式 true（大小写不敏感）为真', () => {
	assert.equal(readNoteStarred('---\nStarred: true\n---\n'), true);
	assert.equal(readNoteStarred('---\nStarred: FALSE\n---\n'), false);
	assert.equal(readNoteStarred('---\nProject: A\n---\n'), false);
});

// ---- 自定义主题条目（[[Plan-20261229-194827]] S7） ----

const cachedJiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { buildNoteContextMenu: buildWithRegistry } = await cachedJiti.import(
	'../src/views/ioto-task/task-view-note-context-menu.ts',
);
const { customThemeRegistry: registry } = await cachedJiti.import(
	'../src/custom-themes/registry.ts',
);

function registerThemes(count) {
	const entries = [];
	for (let i = 1; i <= count; i += 1) {
		entries.push({
			manifest: { id: `theme-${i}`, base: 'simple', name: `Theme ${i}` },
			compiledCss: '',
			rawJson: '{}',
		});
	}
	registry.replaceAll(entries);
}

test('C1 自定义主题追加在 8 档之后，当前档带 (current) 后缀', async () => {
	registerThemes(2);
	const menu = createFakeMenu();
	buildWithRegistry(menu, baseOptions({ appearanceStyle: 'custom:theme-1' }));
	const themeEntry = entryByTitle(
		menu,
		'Task view & priority matrix theme: Theme 1',
	);
	assert.deepEqual(titlesOf(themeEntry.item.submenu), [
		'Glass',
		'Modern',
		'Simple',
		'Card (classic)',
		'Morandi (low-glare)',
		'Sage (fresh green)',
		'Nebula (night indigo)',
		'DeepSeek (Horizon Blue)',
		'Theme 1 (current)',
		'Theme 2',
	]);
	assert.equal(
		titlesOf(themeEntry.item.submenu).includes('Theme 2 (current)'),
		false,
	);
});

test('C2 点击自定义主题档：回调收到 custom:<id>', async () => {
	const received = [];
	const menu = createFakeMenu();
	buildWithRegistry(
		menu,
		baseOptions({
			appearanceStyle: 'glass',
			onSetAppearanceStyle: (style) => received.push(style),
		}),
	);
	const submenu = entryByTitle(menu, 'Task view & priority matrix theme: Glass').item.submenu;
	entryByTitle(submenu, 'Theme 1').item.click();
	await wait(80);
	assert.deepEqual(received, ['custom:theme-1']);
});

test('C3 自定义主题 > 5 个时在子菜单内再套一层「Custom themes」', () => {
	registerThemes(6);
	const menu = createFakeMenu();
	buildWithRegistry(menu, baseOptions({ appearanceStyle: 'glass' }));
	const submenu = entryByTitle(menu, 'Task view & priority matrix theme: Glass').item.submenu;
	assert.equal(titlesOf(submenu).length, 9); // 8 档 + 1 分组
	const group = entryByTitle(submenu, 'Custom themes');
	assert.deepEqual(titlesOf(group.item.submenu), [
		'Theme 1', 'Theme 2', 'Theme 3', 'Theme 4', 'Theme 5', 'Theme 6',
	]);
});

test('C4 无 setSubmenu 的降级平铺仍在删除之上', () => {
	registerThemes(2);
	const menu = createFakeMenu({ withoutSubmenu: true });
	buildWithRegistry(menu, baseOptions({ appearanceStyle: 'custom:theme-1' }));
	const titles = titlesOf(menu);
	const deleteIndex = titles.findIndex((title) => title.startsWith('Delete current task'));
	const customIndex = titles.indexOf('Theme 1 (current)');
	assert.ok(customIndex > 0 && customIndex < deleteIndex);
	registry.clear();
});
