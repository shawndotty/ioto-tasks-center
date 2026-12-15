import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { EntryTemplateSyntaxPanel } = await jiti.import(
	'../src/ui/entry-template-syntax-panel.ts',
);

class FakeElement {
	constructor({ cls = '', text = '' } = {}) {
		this.cls = cls;
		this.text = text;
		this.children = [];
		this.listeners = {};
		this.attributes = {};
		this.hidden = false;
		this.scrollTop = 0;
		this.focused = false;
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

	empty() {
		this.children = [];
	}

	setText(text) {
		this.text = text;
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

	hasClass(cls) {
		return this.cls.split(' ').includes(cls);
	}

	setAttribute(name, value) {
		this.attributes[name] = value;
	}

	removeAttribute(name) {
		delete this.attributes[name];
	}

	addEventListener(type, listener) {
		this.listeners[type] = listener;
	}

	focus() {
		this.focused = true;
	}

	findAll(predicate) {
		const result = [];
		for (const child of this.children) {
			if (predicate(child)) {
				result.push(child);
			}
			result.push(...child.findAll(predicate));
		}
		return result;
	}
}

function createPanel() {
	const containerEl = new FakeElement();
	const textArea = { value: '', selectionStart: 0, selectionEnd: 0 };
	const panel = new EntryTemplateSyntaxPanel({
		containerEl,
		textArea,
		onOpenHelp: () => {},
	});
	return { containerEl, panel };
}

function findTabBar(containerEl) {
	return containerEl.findAll((el) =>
		el.hasClass('ioto-tasks-center__entry-template-tabs'),
	)[0];
}

function findTabs(containerEl) {
	return containerEl.findAll(
		(el) =>
			el.attributes.role === 'tab' &&
			el.hasClass('ioto-tasks-center__entry-template-tab'),
	);
}

function findPanels(containerEl) {
	return containerEl.findAll((el) => el.attributes.role === 'tabpanel');
}

function findBadge(containerEl) {
	return containerEl.findAll((el) =>
		el.hasClass('ioto-tasks-center__entry-template-tab-count'),
	)[0];
}

test('默认激活「动作链预览」，速查面板隐藏', () => {
	const { containerEl } = createPanel();
	const tabs = findTabs(containerEl);
	const panels = findPanels(containerEl);
	// 第一个 tab 是预览，第二个是速查；文案随当前语言，按顺序判断
	assert.equal(tabs.length, 2);
	assert.ok(tabs[0].hasClass('is-active'));
	assert.equal(tabs[0].attributes['aria-selected'], 'true');
	assert.equal(tabs[0].attributes.tabindex, '0');
	assert.ok(!tabs[1].hasClass('is-active'));
	assert.equal(tabs[1].attributes['aria-selected'], 'false');
	assert.equal(tabs[1].attributes.tabindex, '-1');

	const previewPanel = panels[0];
	const quickRefPanel = panels[1];
	assert.equal(previewPanel.hidden, false);
	assert.equal(quickRefPanel.hidden, true);
	assert.ok(previewPanel.hasClass('ioto-tasks-center__entry-template-preview'));
	assert.ok(
		quickRefPanel.hasClass('ioto-tasks-center__entry-template-quickref'),
	);
	assert.ok(tabs[0].id);
	assert.equal(tabs[0].attributes['aria-controls'], previewPanel.id);
	assert.equal(previewPanel.attributes['aria-labelledby'], tabs[0].id);
	assert.equal(tabs[1].attributes['aria-controls'], quickRefPanel.id);
	assert.equal(quickRefPanel.attributes['aria-labelledby'], tabs[1].id);
});

test('点击速查 Tab 切换显隐且不重建面板节点', () => {
	const { containerEl } = createPanel();
	const tabs = findTabs(containerEl);
	const [previewPanel, quickRefPanel] = findPanels(containerEl);

	tabs[1].listeners.click();
	assert.equal(previewPanel.hidden, true);
	assert.equal(quickRefPanel.hidden, false);
	assert.ok(tabs[1].hasClass('is-active'));
	assert.equal(tabs[1].attributes['aria-selected'], 'true');
	assert.equal(tabs[0].attributes.tabindex, '-1');
	assert.equal(findPanels(containerEl)[0], previewPanel);
	assert.equal(findPanels(containerEl)[1], quickRefPanel);

	tabs[0].listeners.click();
	assert.equal(previewPanel.hidden, false);
	assert.equal(quickRefPanel.hidden, true);
});

test('Tab 条方向键切换并 preventDefault，正文按键不被拦截', () => {
	const { containerEl } = createPanel();
	const tabBar = findTabBar(containerEl);
	const tabs = findTabs(containerEl);

	const event = {
		key: 'ArrowRight',
		preventDefault() {
			this.prevented = true;
		},
	};
	tabBar.listeners.keydown(event);
	assert.equal(event.prevented, true);
	assert.ok(tabs[1].hasClass('is-active'));
	assert.equal(tabs[1].focused, true);
	assert.equal(findPanels(containerEl)[1].hidden, false);

	const endEvent = {
		key: 'End',
		preventDefault() {
			this.prevented = true;
		},
	};
	tabBar.listeners.keydown(endEvent);
	assert.ok(tabs[1].hasClass('is-active'));

	const tabEvent = {
		key: 'Tab',
		preventDefault() {
			this.prevented = true;
		},
	};
	tabBar.listeners.keydown(tabEvent);
	assert.notEqual(tabEvent.prevented, true);
});

test('refreshPreview：有校验问题时显示角标，无问题时隐藏', () => {
	const { containerEl, panel } = createPanel();
	const badge = findBadge(containerEl);

	panel.refreshPreview('- [ ] 任务\n{{key:Foo}}');
	assert.equal(badge.hidden, false);
	assert.equal(badge.text, '1');
	assert.ok(badge.hasClass('is-error'));
	assert.ok(badge.attributes.title.includes('1'));
	assert.ok(badge.attributes['aria-label'].includes('1'));

	panel.refreshPreview('- [ ] 任务\n{{key:Enter}}');
	assert.equal(badge.hidden, true);
	assert.equal(badge.text, '');
	assert.ok(!badge.hasClass('is-error'));
	assert.equal(badge.attributes.title, undefined);

	panel.refreshPreview('');
	assert.equal(badge.hidden, true);
	assert.equal(badge.text, '');
});

test('停留在速查 Tab 时刷新不自动切回预览', () => {
	const { containerEl, panel } = createPanel();
	const tabs = findTabs(containerEl);
	const [previewPanel, quickRefPanel] = findPanels(containerEl);

	tabs[1].listeners.click();
	panel.refreshPreview('- [ ] 任务\n{{key:Foo}}');
	assert.equal(previewPanel.hidden, true);
	assert.equal(quickRefPanel.hidden, false);
	assert.ok(tabs[1].hasClass('is-active'));
	assert.equal(findBadge(containerEl).hidden, false);
});
