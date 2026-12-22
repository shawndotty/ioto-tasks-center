// obsidian 依赖只提供 .d.ts，没有运行时代码。
// 这里给出单测所需的最小可实例化实现，仅供 task-note-menu 相关测试使用。

// Obsidian 运行环境始终存在 window 全局；补一个最小实现，
// 让源码里按 lint 规则写的 window.setTimeout 等在 Node 测试里也能运行。
if (typeof globalThis.window === 'undefined') {
	globalThis.window = globalThis;
}

export class TAbstractFile {
	constructor(path) {
		this.path = path;
		this.name = path.split('/').pop() ?? '';
	}
}

export class TFile extends TAbstractFile {
	constructor(path) {
		super(path);
		this.extension = this.name.includes('.')
			? (this.name.split('.').pop() ?? '')
			: '';
		this.basename = this.name.replace(/\.[^.]+$/, '');
	}
}

export class TFolder extends TAbstractFile {}

export function normalizePath(path) {
	return String(path ?? '')
		.replace(/\\/g, '/')
		.replace(/\/{2,}/g, '/')
		.replace(/^\/+|\/+$/g, '');
}

// 批量栏菜单测试需要「源码自己 new Menu()」也能被观察：这里给出可记录的最小实现，
// 每个实例都会推进 `Menu.instances`，测试取最后一个即可断言条目与顺序。
// 记录数组挂在 globalThis 上：jiti 的 moduleCache=false 会让本文件被加载多份，
// 类静态字段不共享，只有 globalThis 是同一个。
const menuInstances = (globalThis.__iotoMenuInstances ??= []);

export class Menu {
	static instances = menuInstances;

	constructor() {
		this.items = [];
		this.shownAtMouseEvent = null;
		this.shownAtPosition = null;
		this.hidden = false;
		menuInstances.push(this);
	}

	addItem(callback) {
		const itemClasses = [];
		const item = {
			title: '',
			icon: null,
			dom: {
				classes: itemClasses,
				addClass(cls) {
					if (!itemClasses.includes(cls)) itemClasses.push(cls);
				},
			},
			isLabel: false,
			checked: false,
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
			setIsLabel(isLabel) {
				item.isLabel = isLabel;
				return item;
			},
			setChecked(checked) {
				item.checked = checked;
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
		this.items.push(item);
		return this;
	}

	addSeparator() {
		this.items.push({ separator: true });
		return this;
	}

	showAtMouseEvent(event) {
		this.shownAtMouseEvent = event;
		return this;
	}

	showAtPosition(position) {
		this.shownAtPosition = position;
		return this;
	}

	hide() {
		this.hidden = true;
	}
}

// 供 item-control-bridge 的 shim 判据使用（`type === MarkdownView`）。
// 真实 Obsidian 里 MarkdownView 与各插件共用同一模块实例，这里用单例类模拟。
export class MarkdownView {}

// 真实 Obsidian 运行时通过 API 导出 moment（`import { moment } from 'obsidian'`）。
// 单测里转发到 npm 版 moment，使语言包等行为与真机一致。
export { default as moment } from 'moment';

const noticeInstances = (globalThis.__iotoNoticeInstances ??= []);

export class Notice {
	static instances = noticeInstances;

	constructor(message) {
		this.message = message;
		noticeInstances.push(this);
	}
}

// 以下为「视图宿主生命周期」测试加载 iotoTaskView.ts 所需的最小运行时实现。
// 真实的 TextFileView 在 Obsidian 运行时由文件视图基类提供，这里只保留可继承的空壳。
export class TextFileView {}

export const Platform = {
	isMobile: false,
	isDesktop: true,
	isPhone: false,
	isTablet: false,
};

export const MarkdownRenderer = {
	render: async () => {},
};

export const setIcon = () => {};

// 以下为「视图宿主生命周期」测试加载 iotoTaskView.ts 所需的最小 UI 类。
// iotoTaskView 静态引入了条目模板弹窗（entryTemplateModals / entryTemplateEditModal），
// 这些弹窗继承 / 实例化 obsidian 的 UI 组件；测试只需 import 成功，不触发其运行路径。
class FakeElement {
	empty() {}
	setText(text) {
		this.text = text;
	}
	addClass(cls) {
		(this.classes ??= []).push(cls);
	}
	createEl() {
		return new FakeElement();
	}
	createDiv() {
		return new FakeElement();
	}
	createSpan() {
		return new FakeElement();
	}
	addEventListener() {}
}

// 记录每个 Modal 实例，供「取消弹窗」路径的测试取到本次打开的模态。
const modalInstances = (globalThis.__iotoModalInstances ??= []);

export class Modal {
	constructor(app) {
		this.app = app;
		this.contentEl = new FakeElement();
		this.titleEl = new FakeElement();
		this.modalEl = new FakeElement();
		modalInstances.push(this);
	}
	open() {
		this.isOpen = true;
		this.onOpen?.();
	}
	close() {
		this.isOpen = false;
		this.onClose?.();
	}
	onOpen() {}
	onClose() {}
	setTitle() {}
}

export class Setting {
	constructor() {}
	setName() {
		return this;
	}
	setDesc() {
		return this;
	}
	setHeading() {
		return this;
	}
	setClass() {
		return this;
	}
	addButton() {
		return this;
	}
	addText() {
		return this;
	}
	addTextArea() {
		return this;
	}
	addToggle() {
		return this;
	}
	addDropdown() {
		return this;
	}
}

const buttonInstances = (globalThis.__iotoButtonInstances ??= []);

export class ButtonComponent {
	static instances = buttonInstances;

	constructor(containerEl) {
		this.containerEl = containerEl;
		this.buttonText = '';
		this.click = null;
		buttonInstances.push(this);
	}
	setButtonText(text) {
		this.buttonText = text;
		return this;
	}
	setCta() {
		return this;
	}
	setClass() {
		return this;
	}
	onClick(handler) {
		this.click = handler;
		return this;
	}
}

export class TextComponent {}
export class TextAreaComponent {}
export class DropdownComponent {}
export class ToggleComponent {}

// preview-leaf 的具名导入需要这两个导出（真实运行时它们只用于 instanceof）。
export class FileView {}
export class WorkspaceLeaf {}

// 批量栏渲染链路会经 menus.ts → settings.ts → 设置页各分节，间接静态引入
// 继承 obsidian 基类的弹窗 / 设置页。这里只要求「能被继承」，方法体一律留空。
export class SuggestModal extends Modal {}
// 记录每个 FuzzySuggestModal 实例，供「先 close() 再 onChooseItem()」时序测试取到本次打开的模态。
// 记录数组挂在 globalThis 上（同 Menu.instances / Notice.instances）：jiti 缓存关闭时本文件会被加载多份。
const fuzzyPickerInstances = (globalThis.__iotoFuzzyPickerInstances ??= []);

export class FuzzySuggestModal extends SuggestModal {
	static instances = fuzzyPickerInstances;

	constructor(app) {
		super(app);
		fuzzyPickerInstances.push(this);
	}
	setPlaceholder() {}
	renderSuggestion() {}
}
export class PluginSettingTab {
	constructor(app, plugin) {
		this.app = app;
		this.plugin = plugin;
		this.containerEl = new FakeElement();
	}
	display() {}
	hide() {}
}
