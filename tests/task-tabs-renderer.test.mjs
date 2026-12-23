import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/task-tabs-obsidian.mjs', import.meta.url).pathname,
	},
});
const { renderTaskTabs } = await jiti.import(
	'../src/views/tasks-center/task-tabs-renderer.ts',
);
const en = (await jiti.import('../src/lang/locale/en.ts')).default;

test('regular tabs show batch edit, all-subtask-fold and presentation settings in order', () => {
	const container = new FakeElement();
	renderTaskTabs(createView(), container);

	const settings = container.children[0].children[1];
	const [batchEditButton, foldButton, settingsButton] = settings.children;

	assert.equal(batchEditButton.cls, 'ioto-tasks-center__tab-batch-edit-button');
	assert.equal(batchEditButton.type, 'button');
	assert.ok(batchEditButton.ariaLabel);
	assert.equal(batchEditButton.title, batchEditButton.ariaLabel);
	assert.equal(batchEditButton.iconName, 'check-square');
	assert.equal(
		foldButton.cls,
		'ioto-tasks-center__tab-all-subtask-fold-button',
	);
	assert.equal(foldButton.type, 'button');
	assert.equal(foldButton.disabled, true);
	assert.equal(settingsButton.cls, 'ioto-tasks-center__tab-settings-button');
});

test('batch edit button delegates to the existing toggle and settings still opens its menu', () => {
	const container = new FakeElement();
	const view = createView();
	renderTaskTabs(view, container);

	const settings = container.children[0].children[1];
	settings.children[0].listeners.click();
	const event = { source: 'settings-button' };
	settings.children[2].listeners.click(event);

	assert.equal(view.toggleCalls, 1);
	assert.equal(view.settingsEvent, event);
});

test('batch edit button stays visible in batch mode and becomes an active x toggle', () => {
	const container = new FakeElement();
	renderTaskTabs(createView({ isBatchEditMode: true }), container);

	const settings = container.children[0].children[1];
	const [batchEditButton, , settingsButton] = settings.children;

	assert.equal(
		batchEditButton.cls,
		'ioto-tasks-center__tab-batch-edit-button is-active',
	);
	assert.equal(batchEditButton.attributes['aria-pressed'], 'true');
	assert.equal(batchEditButton.iconName, 'x');
	assert.equal(batchEditButton.title, en['view.exitBatchEditMode']);
	assert.equal(batchEditButton.ariaLabel, en['view.exitBatchEditMode']);
	assert.equal(settingsButton.cls, 'ioto-tasks-center__tab-settings-button');
});

test('compact layout also shows batch edit, fold and settings in order', () => {
	const container = new FakeElement();
	renderTaskTabs(createView({ isCompactLayout: true }), container);

	const settings = container.children[0].children[1];
	assert.equal(settings.children[0].cls, 'ioto-tasks-center__tab-batch-edit-button');
	assert.equal(
		settings.children[1].cls,
		'ioto-tasks-center__tab-all-subtask-fold-button',
	);
	assert.equal(settings.children[2].cls, 'ioto-tasks-center__tab-settings-button');
});

test('compact filter switcher renders name span + chevrons icon, never duplicate text', () => {
	const container = new FakeElement();
	renderTaskTabs(createView({ isCompactLayout: true }), container);

	const switcher = container.children[0].children[0];
	assert.equal(switcher.cls, 'ioto-tasks-center__task-filter-switcher');
	// 完整句只走 aria/title；按钮本体不写文本节点，否则和 name span 一起出现两遍。
	assert.equal(switcher.ariaLabel, 'Filter tasks');
	assert.equal(switcher.title, 'Filter tasks');
	assert.equal(switcher.text, '');

	const [nameEl, iconEl] = switcher.children;
	assert.equal(nameEl.cls, 'ioto-tasks-center__task-filter-switcher-name');
	assert.equal(nameEl.text, 'All (2)');
	assert.equal(iconEl.cls, 'ioto-tasks-center__task-filter-switcher-icon');
	assert.equal(iconEl.iconName, 'chevrons-up-down');
	assert.equal(iconEl.attributes['aria-hidden'], 'true');
});

test('fold button: available with subtasks shows collapse state and folds all parents', () => {
	const container = new FakeElement();
	const view = createView({
		tasks: [createTask('父'), createTask('子', ['父'])],
	});
	renderTaskTabs(view, container);

	const fold = getFoldButton(container);
	assert.equal(fold.disabled, false);
	assert.equal(fold.iconName, 'chevrons-down-up');
	assert.equal(fold.title, en['command.collapseAllSubtasks']);
	assert.equal(fold.ariaLabel, en['command.collapseAllSubtasks']);
	assert.equal(fold.attributes['aria-pressed'], 'false');

	fold.listeners.click();
	assert.deepEqual([...view.collapsedSubtaskParents], ['3-任务/P/父.md']);
	assert.equal(view.renderCalls, 1);
});

test('fold button: all parents collapsed shows expand state and click clears the set', () => {
	const container = new FakeElement();
	const view = createView({
		tasks: [createTask('父'), createTask('子', ['父'])],
		collapsedSubtaskParents: new Set(['3-任务/P/父.md']),
	});
	renderTaskTabs(view, container);

	const fold = getFoldButton(container);
	assert.equal(fold.iconName, 'chevrons-up-down');
	assert.equal(fold.title, en['command.expandAllSubtasks']);
	assert.equal(fold.ariaLabel, en['command.expandAllSubtasks']);
	assert.equal(fold.attributes['aria-pressed'], 'true');

	fold.listeners.click();
	assert.equal(view.collapsedSubtaskParents.size, 0);
	assert.equal(view.renderCalls, 1);
});

test('fold button: partial collapse stays in collapse state and folds all, never expands existing', () => {
	const container = new FakeElement();
	const view = createView({
		tasks: [
			createTask('父A'),
			createTask('子A', ['父A']),
			createTask('父B'),
			createTask('子B', ['父B']),
		],
		collapsedSubtaskParents: new Set(['3-任务/P/父A.md']),
	});
	renderTaskTabs(view, container);

	const fold = getFoldButton(container);
	assert.equal(fold.attributes['aria-pressed'], 'false');
	assert.equal(fold.iconName, 'chevrons-down-up');

	fold.listeners.click();
	assert.deepEqual([...view.collapsedSubtaskParents].sort(), [
		'3-任务/P/父A.md',
		'3-任务/P/父B.md',
	]);
});

test('fold button disabled when hierarchy display is off, even with subtasks', () => {
	const container = new FakeElement();
	renderTaskTabs(
		createView({
			tasks: [createTask('父'), createTask('子', ['父'])],
			getShowTaskHierarchy: () => false,
		}),
		container,
	);
	assert.equal(getFoldButton(container).disabled, true);
});

test('custom filter tab renders with is-custom class, dataset.tabKey and count badge', () => {
	const container = new FakeElement();
	renderTaskTabs(
		createView({
			activeTaskFilterTab: 'custom:c1',
			getVisibleTaskFilterTabs: () => [
				{ key: 'core', label: 'Core' },
				{ key: 'custom:c1', label: '我的筛选' },
			],
			getTaskFilterCounts: () => ({ core: 1, 'custom:c1': 4 }),
		}),
		container,
	);

	const tabList = container.children[0].children[0];
	const [coreButton, customButton] = tabList.children;
	assert.equal(coreButton.dataset.tabKey, 'core');
	assert.ok(!coreButton.cls.includes('is-custom'));
	assert.equal(customButton.dataset.tabKey, 'custom:c1');
	assert.ok(customButton.cls.includes('is-custom'));
	assert.ok(customButton.cls.includes('is-active'));
	assert.equal(customButton.children[0].text, '我的筛选');
	assert.equal(customButton.children[1].text, '4');
});

test('compact switcher menu includes custom tabs with counts and switches on click', () => {
	globalThis.__iotoMenuInstances?.splice(0, globalThis.__iotoMenuInstances.length);
	const container = new FakeElement();
	const view = createView({
		isCompactLayout: true,
		activeTaskFilterTab: 'core',
		getVisibleTaskFilterTabs: () => [
			{ key: 'core', label: 'Core' },
			{ key: 'custom:c1', label: '我的筛选' },
		],
		getTaskFilterCounts: () => ({ core: 1, 'custom:c1': 4 }),
		getTaskFilterSwitcherTexts: () => ({
			label: 'Filter: Core (1)',
			visible: 'Core (1)',
		}),
	});
	renderTaskTabs(view, container);

	const switcher = container.children[0].children[0];
	switcher.listeners.click({});

	const menus = globalThis.__iotoMenuInstances ?? [];
	const menu = menus[menus.length - 1];
	assert.ok(menu, 'Menu should be instantiated');
	assert.deepEqual(menu.items.map((item) => item.title), ['Core (1)', '我的筛选 (4)']);
	menu.items[1].click();
	assert.equal(view.activeTaskFilterTab, 'custom:c1');
	assert.equal(view.renderCalls, 1);
});

function getFoldButton(container) {
	return container.children[0].children[1].children[1];
}

function createTask(name, upTaskTitles = []) {
	return {
		path: `3-任务/P/${name}.md`,
		basename: name,
		title: name,
		upTaskTitles,
		mtime: 0,
		ctime: 0,
	};
}

function createView(overrides = {}) {
	return {
		isBatchEditMode: false,
		isCompactLayout: false,
		activeTaskFilterTab: 'core',
		tasks: [],
		collapsedSubtaskParents: new Set(),
		renderCalls: 0,
		toggleCalls: 0,
		settingsEvent: null,
		getVisibleTaskFilterTabs: () => [
			{ key: 'core', label: 'Core' },
			{ key: 'all', label: 'All' },
		],
		getTaskFilterCounts: () => ({ core: 1, all: 2 }),
		getTaskFilterSwitcherTexts: () => ({
			label: 'Filter tasks',
			visible: 'All (2)',
		}),
		getTaskListSortMode: () => 'created-desc',
		getTaskListCustomSortProperty: () => '',
		getTaskListCustomSortDirection: () => 'asc',
		getShowTaskHierarchy: () => true,
		render() {
			this.renderCalls += 1;
		},
		toggleBatchEditMode() {
			this.toggleCalls += 1;
		},
		showTaskPresentationMenu(event) {
			this.settingsEvent = event;
		},
		...overrides,
	};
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
		const next = on ?? !has;
		if (next && !has) {
			classes.push(cls);
		}

		if (!next && has) {
			classes.splice(classes.indexOf(cls), 1);
		}

		this.cls = classes.join(' ');
	}

	removeClass(cls) {
		this.toggleClass(cls, false);
	}

	setAttribute(name, value) {
		this.attributes[name] = value;
	}

	getBoundingClientRect() {
		return this._rect ?? { left: 0, right: 120, width: 120, top: 0, bottom: 30, height: 30 };
	}

	addEventListener(type, listener) {
		this.listeners[type] = listener;
	}
}

test('non-compact tab buttons bind contextmenu and preventDefault, compact switcher does not', () => {
	globalThis.__iotoMenuInstances?.splice(0, globalThis.__iotoMenuInstances.length);
	const container = new FakeElement();
	renderTaskTabs(
		createView({
			getVisibleTaskFilterTabs: () => [{ key: 'core', label: 'Core' }],
			getCustomTaskFilterTabs: () => [],
			getHiddenTaskFilterTabs: () => [],
		}),
		container,
	);
	const tabButton = container.children[0].children[0].children[0];
	assert.equal(typeof tabButton.listeners.contextmenu, 'function');
	let prevented = false;
	tabButton.listeners.contextmenu({ preventDefault() { prevented = true; }, stopPropagation() {} });
	assert.equal(prevented, true);
	assert.equal((globalThis.__iotoMenuInstances ?? []).length, 1);

	globalThis.__iotoMenuInstances?.splice(0, globalThis.__iotoMenuInstances.length);
	const compactContainer = new FakeElement();
	renderTaskTabs(createView({ isCompactLayout: true }), compactContainer);
	const switcher = compactContainer.children[0].children[0];
	assert.equal(switcher.listeners.contextmenu, undefined);
	assert.equal((globalThis.__iotoMenuInstances ?? []).length, 0);
});
