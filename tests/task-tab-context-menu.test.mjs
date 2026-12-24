import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createJiti } from 'jiti';
import { TFolder } from './stubs/obsidian.mjs';

const jiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});
const { renderTaskTabs } = await jiti.import(
	'../src/views/tasks-center/task-tabs-renderer.ts',
);
const { TaskCustomFilterModal } = await jiti.import(
	'../src/ui/taskCustomFilterModal.ts',
);

let modalOpens = [];
let originalModalOpen;
let originalWindow;

before(() => {
	originalWindow = globalThis.window;
	globalThis.window = {
		setTimeout: (fn) => {
			fn();
			return 0;
		},
	};
	originalModalOpen = TaskCustomFilterModal.prototype.open;
	TaskCustomFilterModal.prototype.open = function () {
		modalOpens.push(this);
	};
});

after(() => {
	TaskCustomFilterModal.prototype.open = originalModalOpen;
	globalThis.window = originalWindow;
});

test('内置 tab 右键严格只有隐藏一项，最后 1 个可见时禁用，否则隐藏并回写名单', () => {
	const menus = globalThis.__iotoMenuInstances;
	menus.splice(0, menus.length);

	const view = createMenuView({ visibleKeys: ['core'] });
	const { coreButton } = renderWithMenuView(view);
	coreButton.listeners.contextmenu(fakeMouseEvent());

	assert.equal(menus.length, 1);
	const onlyMenu = menus[0];
	assert.equal(onlyMenu.items.length, 1);
	assert.equal(onlyMenu.items[0].title, 'Hide filter tab');
	assert.equal(onlyMenu.items[0].icon, 'eye-off');
	assert.equal(onlyMenu.items[0].separator, undefined);
	assert.equal(onlyMenu.items[0].disabled, true);

	const view2 = createMenuView({
		visibleKeys: ['core', 'today'],
		hiddenIds: [],
	});
	const { coreButton: core2 } = renderWithMenuView(view2);
	core2.listeners.contextmenu(fakeMouseEvent());
	const menu2 = menus[menus.length - 1];
	assert.equal(menu2.items.length, 1);
	assert.equal(menu2.items[0].disabled, false);
	menu2.items[0].click();
	assert.deepEqual(view2.hiddenUpdates, [['core']]);
});

test('自定义 tab 右键菜单顺序、图标、首末左右移禁用规则正确', () => {
	const view = createMenuView({
		customTabs: [makeCfg('custom:a', 'A'), makeCfg('custom:b', 'B')],
		visibleKeys: ['core', 'custom:a', 'custom:b'],
	});
	const { buttons } = renderWithMenuView(view);

	buttons.get('custom:a').listeners.contextmenu(fakeMouseEvent());
	const menu = globalThis.__iotoMenuInstances.at(-1);
	assert.equal(menu.items.length, 7);
	assert.deepEqual(menu.items.map((item) => item.separator || item.title), [
		'Edit filter tab',
		'Hide filter tab',
		true,
		'Move left',
		'Move right',
		true,
		'New filter tab',
	]);
	assert.deepEqual(
		menu.items.filter((item) => !item.separator).map((item) => item.icon),
		['pencil', 'eye-off', 'arrow-left', 'arrow-right', 'plus'],
	);
	assert.equal(menu.items[3].disabled, true);
	assert.equal(menu.items[4].disabled, false);

	buttons.get('custom:b').listeners.contextmenu(fakeMouseEvent());
	const menuB = globalThis.__iotoMenuInstances.at(-1);
	assert.equal(menuB.items[3].disabled, false);
	assert.equal(menuB.items[4].disabled, true);
});

test('左右移以相邻可见自定义项为参照，跨越中间被隐藏的自定义项', () => {
	const view = createMenuView({
		customTabs: [
			makeCfg('custom:a', 'A'),
			makeCfg('custom:x', 'X'),
			makeCfg('custom:b', 'B'),
		],
		hiddenIds: ['custom:x'],
		visibleKeys: ['core', 'custom:a', 'custom:b'],
	});
	const { buttons } = renderWithMenuView(view);

	buttons.get('custom:b').listeners.contextmenu(fakeMouseEvent());
	let menu = globalThis.__iotoMenuInstances.at(-1);
	menu.items[3].click();
	assert.deepEqual(view.customUpdates.at(-1).map((item) => item.id), [
		'custom:b',
		'custom:a',
		'custom:x',
	]);

	buttons.get('custom:a').listeners.contextmenu(fakeMouseEvent());
	menu = globalThis.__iotoMenuInstances.at(-1);
	menu.items[4].click();
	assert.deepEqual(view.customUpdates.at(-1).map((item) => item.id), [
		'custom:x',
		'custom:b',
		'custom:a',
	]);
});

test('点击编辑原位替换并保留顺序，点击新建末尾追加；配置已删时不弹窗', () => {
	const view = createMenuView({
		customTabs: [makeCfg('custom:a', 'A'), makeCfg('custom:b', 'B')],
		visibleKeys: ['core', 'custom:a', 'custom:b'],
	});
	const { buttons } = renderWithMenuView(view);

	modalOpens = [];
	buttons.get('custom:b').listeners.contextmenu(fakeMouseEvent());
	globalThis.__iotoMenuInstances.at(-1).items[0].click();
	assert.equal(modalOpens.length, 1);
	const editModal = modalOpens[0];
	assert.deepEqual(editModal.options.projectOptions, ['ProjA', 'ProjB']);
	const edited = { ...editModal.draft, label: 'B2' };
	return editModal.options.onSave(edited).then(() => {
		assert.deepEqual(view.customUpdates.at(-1).map((item) => [item.id, item.label]), [
			['custom:a', 'A'],
			['custom:b', 'B2'],
		]);

		buttons.get('core').listeners.contextmenu(fakeMouseEvent());
		buttons.get('custom:a').listeners.contextmenu(fakeMouseEvent());
		globalThis.__iotoMenuInstances.at(-1).items[6].click();
		assert.equal(modalOpens.length, 2);
			const createModal = modalOpens[1];
			assert.deepEqual(createModal.options.projectOptions, ['ProjA', 'ProjB']);
			const created = { ...createModal.draft, id: 'custom:new', label: 'New' };
		return createModal.options.onSave(created).then(() => {
			assert.deepEqual(view.customUpdates.at(-1).map((item) => item.id), [
				'custom:a',
				'custom:b',
				'custom:new',
			]);

			view.customState = [];
			modalOpens = [];
			buttons.get('custom:a').listeners.contextmenu(fakeMouseEvent());
			globalThis.__iotoMenuInstances.at(-1).items[0].click();
			assert.equal(modalOpens.length, 0);
		});
	});
});

function fakeMouseEvent() {
	return {
		preventDefault() {},
		stopPropagation() {},
	};
}

function makeCfg(id, label) {
	return {
		id,
		label,
		matchMode: 'all',
		conditions: [
			{ id: `${id}-0`, fieldType: 'title', operator: 'contains', value: 'x' },
		],
	};
}

function createMenuView(overrides = {}) {
	const customState = overrides.customTabs ?? [];
	const hiddenState = [...(overrides.hiddenIds ?? [])];
	const rootFolder = new TFolder('3-任务');
	rootFolder.children = ['ProjB', 'ProjA'].map(
		(name) => new TFolder(`3-任务/${name}`),
	);
	return {
		isCompactLayout: false,
		isBatchEditMode: false,
		activeTaskFilterTab: 'core',
		tasks: [],
		collapsedSubtaskParents: new Set(),
		hiddenUpdates: [],
		customUpdates: [],
		customState,
		hiddenState,
		app: {
			workspace: { getLeavesOfType: () => [], getMostRecentLeaf: () => null },
			vault: {
				getAbstractFileByPath: (path) =>
					path === '3-任务' ? rootFolder : null,
			},
		},
		getTasksRootPath: () => '3-任务',
		getVisibleTaskFilterTabs() {
			return (overrides.visibleKeys ?? ['core']).map((key) => ({
				key,
				label: key,
			}));
		},
		getCustomTaskFilterTabs() {
			return this.customState;
		},
		getHiddenTaskFilterTabs() {
			return this.hiddenState;
		},
		getTaskFilterCounts: () => ({}),
		getTaskFilterSwitcherTexts: () => ({ label: 'Filter', visible: 'All' }),
		getTaskListSortMode: () => 'created-desc',
		getTaskListCustomSortProperty: () => '',
		getTaskListCustomSortDirection: () => 'asc',
		getShowTaskHierarchy: () => true,
		render() {},
		toggleBatchEditMode() {},
		showTaskPresentationMenu() {},
		async updateHiddenTaskFilterTabs(ids) {
			this.hiddenUpdates.push(ids);
		},
		async updateCustomTaskFilterTabs(next) {
			this.customUpdates.push(next);
		},
	};
}

function renderWithMenuView(view) {
	const container = new FakeElement();
	renderTaskTabs(view, container);
	const tabList = container.children[0].children[0];
	const buttons = new Map(
		tabList.children.map((el) => [el.dataset.tabKey, el]),
	);
	return { coreButton: tabList.children[0], buttons };
}

class FakeElement {
	constructor({ cls = '', text = '' } = {}) {
		this.cls = cls;
		this.text = text;
		this.children = [];
		this.listeners = {};
		this.dataset = {};
		this.attributes = {};
		this.scrollLeft = 0;
	}

	createDiv(options = {}) {
		return this.append(new FakeElement(options));
	}

	createEl(_tag, options = {}) {
		return this.append(new FakeElement(options));
	}

	createSpan(options = {}) {
		return this.append(new FakeElement(options));
	}

	append(element) {
		this.children.push(element);
		return element;
	}

	addClass(cls) {
		this.cls = `${this.cls} ${cls}`.trim();
	}

	toggleClass(cls, on) {
		const classes = this.cls.split(' ').filter(Boolean);
		const has = classes.includes(cls);
		if (on && !has) classes.push(cls);
		if (!on && has) classes.splice(classes.indexOf(cls), 1);
		this.cls = classes.join(' ');
	}

	setAttribute(name, value) {
		this.attributes[name] = value;
	}

	getBoundingClientRect() {
		return { left: 0, right: 120, width: 120, top: 0, bottom: 30, height: 30 };
	}

	addEventListener(type, listener) {
		this.listeners[type] = listener;
	}
}
