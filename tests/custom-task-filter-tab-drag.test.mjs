import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});
const { renderTaskTabs } = await jiti.import(
	'../src/views/tasks-center/task-tabs-renderer.ts',
);
const { shouldSuppressTaskTabClick } = await jiti.import(
	'../src/views/tasks-center/task-tab-drag.ts',
);

function setupDragScene() {
	const custom = [
		{ id: 'custom:a', label: 'A' },
		{ id: 'custom:b', label: 'B' },
		{ id: 'custom:c', label: 'C' },
	];
	const view = {
		isCompactLayout: false,
		isBatchEditMode: false,
		activeTaskFilterTab: 'core',
		tasks: [],
		collapsedSubtaskParents: new Set(),
		custom,
		updates: [],
		renderCalls: 0,
		getVisibleTaskFilterTabs: () => [
			{ key: 'core', label: 'Core' },
			{ key: 'today', label: 'Today' },
			{ key: 'custom:a', label: 'A' },
			{ key: 'custom:b', label: 'B' },
			{ key: 'custom:c', label: 'C' },
		],
		getCustomTaskFilterTabs() {
			return this.custom;
		},
		getTaskFilterCounts: () => ({}),
		getTaskListSortMode: () => 'created-desc',
		getTaskListCustomSortProperty: () => '',
		getTaskListCustomSortDirection: () => 'asc',
		getShowTaskHierarchy: () => true,
		render() {
			this.renderCalls += 1;
		},
		toggleBatchEditMode() {},
		showTaskPresentationMenu() {},
		async updateCustomTaskFilterTabs(next) {
			this.updates.push(next);
			this.custom = next;
		},
	};
	const container = new FakeElement();
	renderTaskTabs(view, container);
	const tabList = container.children[0].children[0];
	const byKey = new Map(
		tabList.children.map((el) => [el.dataset.tabKey, el]),
	);
	return { view, tabList, byKey };
}

test('仅自定义按钮 draggable 且绑定拖拽监听，内置按钮不绑定拖拽', () => {
	const { byKey } = setupDragScene();
	const core = byKey.get('core');
	assert.notEqual(core.draggable, true);
	assert.equal(core.listeners.dragstart, undefined);
	assert.equal(core.listeners.drop, undefined);

	const customA = byKey.get('custom:a');
	assert.equal(customA.draggable, true);
	assert.ok(customA.cls.includes('is-custom'));
	assert.equal(typeof customA.listeners.dragstart, 'function');
});

test('拖拽源 dragstart → 目标 dragover 左右半插入线 → drop 落盘且不手动 render、不误触 click', async () => {
	const { view, tabList, byKey } = setupDragScene();
	const btnA = byKey.get('custom:a');
	const btnC = byKey.get('custom:c');

	btnC.listeners.dragstart({ dataTransfer: { setData() {} } });
	assert.ok(btnC.cls.includes('is-dragging'));

	let prevented = false;
	btnC._rect = { left: 0, right: 120, width: 120 };
	btnA._rect = { left: 200, right: 320, width: 120 };
	tabList._rect = { left: 0, right: 500, width: 500 };

	btnA.listeners.dragover({
		clientX: 210,
		preventDefault() {
			prevented = true;
		},
		dataTransfer: {},
	});
	assert.equal(prevented, true);
	assert.ok(btnA.cls.includes('is-drop-before'));
	assert.ok(btnC.cls.includes('is-dragging'), '源按钮 is-dragging 保留');

	btnA.listeners.dragover({
		clientX: 290,
		preventDefault() {},
		dataTransfer: {},
	});
	assert.ok(btnA.cls.includes('is-drop-after'));
	assert.ok(!btnA.cls.includes('is-drop-before'));

	btnA.listeners.drop({
		clientX: 290,
		preventDefault() {},
	});
	await new Promise((resolve) => setTimeout(resolve, 0));

	assert.equal(view.updates.length, 1);
	assert.deepEqual(view.custom.map((item) => item.id), [
		'custom:a',
		'custom:c',
		'custom:b',
	]);
	assert.equal(view.renderCalls, 0, 'drop 绝不手动调 view.render()');
	for (const child of tabList.children) {
		assert.ok(!child.cls.includes('is-dragging'));
		assert.ok(!child.cls.includes('is-drop-before'));
		assert.ok(!child.cls.includes('is-drop-after'));
	}

	// drop 后 <200ms 内合成 click 被吞掉；200ms 后人工点击正常切换
	view.activeTaskFilterTab = 'core';
	btnA.listeners.click();
	assert.equal(view.activeTaskFilterTab, 'core');
	assert.equal(view.renderCalls, 0);

	const realNow = Date.now;
	try {
		Date.now = () => realNow() + 500;
		btnA.listeners.click();
		assert.equal(view.activeTaskFilterTab, 'custom:a');
	} finally {
		Date.now = realNow;
	}
	assert.equal(shouldSuppressTaskTabClick(Date.now() + 1000), false);
});

test('拖到左半时按 before 插入；边缘 dragover 触发横向自动滚动', () => {
	const { view, tabList, byKey } = setupDragScene();
	const btnA = byKey.get('custom:a');
	const btnC = byKey.get('custom:c');
	tabList._rect = { left: 100, right: 500, width: 400 };
	btnA._rect = { left: 120, right: 240, width: 120 };

	btnC.listeners.dragstart({ dataTransfer: { setData() {} } });
	btnA.listeners.dragover({
		clientX: 115,
		preventDefault() {},
		dataTransfer: {},
	});
	assert.equal(tabList.scrollLeft, -12);

	btnA.listeners.drop({ clientX: 130, preventDefault() {} });
	assert.deepEqual(view.custom.map((item) => item.id), [
		'custom:c',
		'custom:a',
		'custom:b',
	]);
});

test('dragend 取消拖拽清理状态与 class，原位 drop 不写盘', async () => {
	const { view, byKey } = setupDragScene();
	const btnA = byKey.get('custom:a');
	const btnB = byKey.get('custom:b');

	btnA.listeners.dragstart({ dataTransfer: { setData() {} } });
	assert.ok(btnA.cls.includes('is-dragging'));
	btnA.listeners.dragend({});
	assert.ok(!btnA.cls.includes('is-dragging'));

	btnA.listeners.dragstart({ dataTransfer: { setData() {} } });
	btnA.listeners.drop({ clientX: 10, preventDefault() {} });
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(view.updates.length, 0);

	// 拖 A 到相邻 B 的左侧（已在 B 前，顺序不变）也不写盘
	btnB._rect = { left: 0, right: 120, width: 120 };
	btnA.listeners.dragstart({ dataTransfer: { setData() {} } });
	btnB.listeners.drop({ clientX: 10, preventDefault() {} });
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(view.updates.length, 0);
});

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

	removeClass(cls) {
		this.toggleClass(cls, false);
	}

	toggleClass(cls, on) {
		const classes = this.cls.split(' ').filter(Boolean);
		const has = classes.includes(cls);
		const next = on ?? !has;
		if (next && !has) classes.push(cls);
		if (!next && has) classes.splice(classes.indexOf(cls), 1);
		this.cls = classes.join(' ');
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
