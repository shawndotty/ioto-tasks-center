/**
 * CustomThemeLoader 单测（[[Plan-20261229-203621]] S5）：
 * mock vault 时序、并发补扫、文件夹事件、<style> 注入/卸载、
 * selfCheck 静态声明、createTheme 异常、getAgentSpec 路径注入、warnings 透传。
 * Agent 规范交互流程断言（[[Plan-20261229-215640]] S4）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const STUB = new URL('./stubs/obsidian.mjs', import.meta.url).pathname;
const jiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: { obsidian: STUB },
});

const obs = await jiti.import('./stubs/obsidian.mjs');
const { TFile, TFolder, Notice, Platform } = obs;

const { CustomThemeLoader } = await jiti.import('../src/custom-themes/loader.ts');
const { customThemeRegistry } = await jiti.import('../src/custom-themes/registry.ts');
const { compileAllThemes, compileThemeCss } = await jiti.import('../src/custom-themes/compiler.ts');
const {
	DEFAULT_CUSTOM_THEMES_FOLDER,
	CUSTOM_THEME_STYLE_ID,
} = await jiti.import('../src/custom-themes/schema.ts');
const {
	normalizeTaskViewAppearanceStyleOnLoad,
	revalidateThemeSelection,
} = await jiti.import('../src/settings-normalizers.ts');

function themeManifest(overrides = {}) {
	return {
		schemaVersion: 1,
		id: 'oat-paper',
		name: 'Oat Paper',
		base: 'simple',
		mode: 'light',
		palette: {
			light: {
				canvas: '#F1ECE3',
				surface: '#FCF9F3',
				row: '#FFFFFF',
				text: '#2E2923',
				textMuted: '#5C5348',
				textFaint: '#6B6154',
				accent: '#8A5A2B',
				textOnAccent: '#FFFFFF',
			},
		},
		...overrides,
	};
}

function createFakeDocument() {
	const elements = new Map();
	const head = {
		children: [],
		appendChild(el) {
			el.parent = head;
			head.children.push(el);
			if (el.id) elements.set(el.id, el);
		},
	};
	return {
		head,
		createElement(tag) {
			const el = {
				tagName: tag,
				id: '',
				textContent: '',
				parent: null,
				remove() {
					if (el.parent) {
						const i = el.parent.children.indexOf(el);
						if (i >= 0) el.parent.children.splice(i, 1);
					}
					if (el.id && elements.get(el.id) === el) elements.delete(el.id);
					el.parent = null;
				},
			};
			return el;
		},
		getElementById(id) {
			return elements.get(id) ?? null;
		},
		querySelector() {
			return null;
		},
	};
}

function createHarness() {
	const doc = createFakeDocument();
	globalThis.activeDocument = doc;
	const vaultEvents = new Map();
	const cleanups = [];
	const state = {
		folder: null,
		folderPath: DEFAULT_CUSTOM_THEMES_FOLDER,
		files: new Map(),
		readCalls: 0,
		createCalls: [],
		createFolderCalls: [],
		failCreate: false,
		failCreateFolder: false,
	};
	const vault = {
		getAbstractFileByPath(path) {
			if (state.folder && state.folder.path === path) return state.folder;
			return state.files.get(path)?.file ?? null;
		},
		async read(file) {
			state.readCalls += 1;
			return state.files.get(file.path).content;
		},
		async createFolder(path) {
			state.createFolderCalls.push(path);
			if (state.failCreateFolder) throw new Error('mkdir failed');
			const folder = new TFolder(path);
			folder.children = [];
			state.folder = folder;
			return folder;
		},
		async create(path, content) {
			if (state.failCreate) throw new Error('create failed');
			state.createCalls.push([path, content]);
			const file = new TFile(path);
			state.files.set(path, { content, file });
			if (state.folder) state.folder.children.push(file);
			return file;
		},
		on(name, cb) {
			if (!vaultEvents.has(name)) vaultEvents.set(name, []);
			vaultEvents.get(name).push(cb);
			return { name };
		},
	};
	const app = { vault };
	const plugin = {
		register(fn) {
			cleanups.push(fn);
			return fn;
		},
		registerEvent() {},
		unload() {
			for (const fn of cleanups.splice(0)) fn();
		},
	};
	const loader = new CustomThemeLoader(
		app,
		plugin,
		() => state.folderPath,
	);
	return {
		doc,
		app,
		vault,
		plugin,
		loader,
		state,
		emit(name, ...args) {
			for (const cb of vaultEvents.get(name) ?? []) cb(...args);
		},
	};
}

function setFolder(harness, folderPath, files) {
	const folder = new TFolder(folderPath);
	folder.children = [];
	harness.state.folder = folder;
	harness.state.folderPath = folderPath;
	harness.state.files.clear();
	for (const [name, content] of Object.entries(files)) {
		const file = new TFile(`${folderPath}/${name}`);
		folder.children.push(file);
		harness.state.files.set(file.path, { content, file });
	}
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('S1 启动时序：就绪前不归一化/不落盘，就绪后合法主题保留，真正删除才回落 glass', async () => {
	const h = createHarness();
	h.loader.attach();

	// 启动期 vault 文件表为空：rescan 返回空表，但 loadSettings 阶段必须保留原值。
	await h.loader.rescan();
	assert.deepEqual(h.loader.getThemes(), []);
	const style = 'custom:oat-paper';
	let appearanceStyle = normalizeTaskViewAppearanceStyleOnLoad(style);
	let saveCalls = 0;
	assert.equal(appearanceStyle, 'custom:oat-paper');
	assert.equal(saveCalls, 0);

	// 模拟 main：事件在未就绪时只早退；onLayoutReady 后首扫+复验。
	await h.loader.rescan();
	assert.equal(h.loader.getThemes().length, 0);

	setFolder(h, DEFAULT_CUSTOM_THEMES_FOLDER, {
		'oat-paper.json': JSON.stringify(themeManifest()),
	});
	await h.loader.rescan();
	assert.equal(h.loader.getThemes().length, 1);
	const kept = revalidateThemeSelection(appearanceStyle, h.loader.getThemes());
	appearanceStyle = kept.appearanceStyle;
	if (kept.fellBack) saveCalls += 1;
	assert.equal(appearanceStyle, 'custom:oat-paper');
	assert.equal(kept.fellBack, false);
	assert.equal(saveCalls, 0);

	// 真正删除主题文件 → 复验回落 glass，且只落盘一次。
	setFolder(h, DEFAULT_CUSTOM_THEMES_FOLDER, {});
	await h.loader.rescan();
	const reverted = revalidateThemeSelection(appearanceStyle, h.loader.getThemes());
	appearanceStyle = reverted.appearanceStyle;
	if (reverted.fellBack) saveCalls += 1;
	assert.equal(appearanceStyle, 'glass');
	assert.equal(reverted.fellBack, true);
	assert.equal(saveCalls, 1);
});

test('S1 rescanQueued：并发调用补扫一次，不丢第二次变更', async () => {
	const h = createHarness();
	h.loader.attach();
	setFolder(h, DEFAULT_CUSTOM_THEMES_FOLDER, {
		'oat-paper.json': JSON.stringify(themeManifest()),
	});
	const first = h.loader.rescan();
	const second = h.loader.rescan();
	await Promise.all([first, second]);
	assert.equal(h.state.readCalls, 2);
	assert.equal(h.loader.getThemes().length, 1);
});

test('S1/S4 事件门禁与文件夹级事件：未就绪忽略；TFolder 删除与 rename 旧路径触发重扫', async () => {
	const h = createHarness();
	h.loader.attach();
	setFolder(h, DEFAULT_CUSTOM_THEMES_FOLDER, {
		'oat-paper.json': JSON.stringify(themeManifest()),
	});

	// 未就绪：忽略
	h.emit('create', new TFile(`${DEFAULT_CUSTOM_THEMES_FOLDER}/x.json`));
	await delay(340);
	assert.equal(h.state.readCalls, 0);

	h.loader.setReady(true);

	// 文件夹被删除
	h.emit('delete', new TFolder(DEFAULT_CUSTOM_THEMES_FOLDER));
	await delay(340);
	assert.equal(h.state.readCalls, 1);

	// rename 到别处：旧路径仍在主题文件夹内 → 触发重扫
	const moved = new TFile('2-输出/moved.json');
	h.emit('rename', moved, `${DEFAULT_CUSTOM_THEMES_FOLDER}/old.json`);
	await delay(340);
	assert.equal(h.state.readCalls, 2);

	// 祖先文件夹事件 → 触发重扫
	h.emit('delete', new TFolder('0-辅助'));
	await delay(340);
	assert.equal(h.state.readCalls, 3);
});

test('S3 <style> 注入与卸载清理、createTheme 异常、warnings 透传', async () => {
	const h = createHarness();
	h.loader.attach();
	setFolder(h, DEFAULT_CUSTOM_THEMES_FOLDER, {
		'oat-paper.json': JSON.stringify(themeManifest()),
		'sage-theme.json': JSON.stringify(
			themeManifest({ id: 'sage-theme', base: 'sage' }),
		),
	});
	let uiRefreshes = 0;
	let themeChanges = 0;
	h.loader.setSettingsUiListener(() => {
		uiRefreshes += 1;
	});
	h.loader.setOnThemesChanged(() => {
		themeChanges += 1;
	});
	await h.loader.rescan();
	assert.equal(themeChanges, 1);
	assert.equal(uiRefreshes, 1);
	const styleEl = h.doc.getElementById(CUSTOM_THEME_STYLE_ID);
	assert.ok(styleEl);
	assert.match(styleEl.textContent, /is-ctc-oat-paper/);
	assert.equal(h.loader.getErrors().length, 0);
	const warnings = h.loader.getWarnings();
	assert.equal(warnings.length, 1);
	assert.equal(warnings[0].file, 'sage-theme.json');
	assert.equal(warnings[0].warnings[0].field, 'base');

	// createTheme：vault.create 抛错 → ok=false 且不静默
	h.state.failCreate = true;
	const failed = await h.loader.createTheme(
		JSON.stringify(themeManifest({ id: 'new-theme' })),
	);
	assert.equal(failed.ok, false);
	assert.match(failed.errors[0].message, /写入主题文件失败/);
	h.state.failCreate = false;

	// createTheme：ensureFolder 抛错
	h.state.folder = null;
	h.state.folderPath = DEFAULT_CUSTOM_THEMES_FOLDER;
	h.state.failCreateFolder = true;
	const mkFailed = await h.loader.createTheme(
		JSON.stringify(themeManifest({ id: 'new-theme' })),
	);
	assert.equal(mkFailed.ok, false);
	assert.match(mkFailed.errors[0].message, /写入主题文件失败/);

	// 卸载清理：<style> 移除 + 注册表清空
	h.plugin.unload();
	assert.equal(h.doc.getElementById(CUSTOM_THEME_STYLE_ID), null);
	assert.deepEqual(h.loader.getThemes(), []);
});

test('S3 selfCheck：缺失注入 style 失败；auto 双色板其一透明失败；均合格通过', () => {
	const h = createHarness();
	const manifest = themeManifest({
		id: 'cha-theme',
		mode: 'auto',
		palette: {
			light: { canvas: '#F1ECE3', surface: '#FCF9F3', row: '#FFFFFF', text: '#2E2923' },
			dark: { canvas: '#171512', surface: '#201D19', row: '#26221D', text: '#F4EFE6' },
		},
	});
	// 直接注册（校验器会拒绝半透明 canvas，这里构造注册表里的坏数据验证自检本身）
	const register = (raw) => {
		customThemeRegistry.replaceAll([
			{
				manifest: raw,
				compiledCss: compileThemeCss(raw),
				rawJson: JSON.stringify(raw),
			},
		]);
	};
	const styleEl = h.doc.createElement('style');
	styleEl.id = CUSTOM_THEME_STYLE_ID;
	h.doc.head.appendChild(styleEl);

	// 1) 无 style / 空 style：checkbox/canvas 规则失败
	register(manifest);
	styleEl.textContent = '';
	let result = h.loader.selfCheck('cha-theme');
	assert.equal(result.ok, false);
	assert.equal(result.items.find((i) => i.name === 'checkboxRule').ok, false);
	assert.equal(result.items.find((i) => i.name === 'canvasBackground').ok, false);

	// 2) 双色板均不透明 + style 有内容：通过
	styleEl.textContent = compileAllThemes([manifest]);
	result = h.loader.selfCheck('cha-theme');
	assert.equal(result.ok, true);
	assert.equal(result.items.find((i) => i.name === 'canvasOpaque').ok, true);
	assert.match(
		result.items.find((i) => i.name === 'checkboxRule').detail,
		/style#ioto-tc-custom-theme-styles length \d+/,
	);

	// 3) auto 双色板其一透明：失败
	const badDark = themeManifest({
		id: 'cha-theme',
		mode: 'auto',
		palette: {
			light: { canvas: '#F1ECE3', surface: '#FCF9F3', row: '#FFFFFF' },
			dark: { canvas: 'rgba(0, 0, 0, 0.5)', surface: '#201D19', row: '#26221D' },
		},
	});
	register(badDark);
	styleEl.textContent = compileAllThemes([badDark]);
	result = h.loader.selfCheck('cha-theme');
	assert.equal(result.ok, false);
	assert.equal(result.items.find((i) => i.name === 'canvasOpaque').ok, false);
	assert.match(result.items.find((i) => i.name === 'canvasOpaque').detail, /dark:/);

	// 4) 无主题
	assert.equal(h.loader.selfCheck(null).items[0].name, 'noTheme');
	customThemeRegistry.clear();
});

test('S6 getAgentSpec 注入当前目录并含支持度标注与 popout 边界', () => {
	const h = createHarness();
	const spec = h.loader.getAgentSpec({ folderPath: '2-输出/我的主题' });
	assert.ok(spec.includes('2-输出/我的主题/<id>.json'));
	assert.ok(spec.includes('popout'));
	assert.ok(spec.includes('完全支持'));
	assert.ok(spec.includes('仅 base: glass 生效'));
	const defaultSpec = h.loader.getAgentSpec();
	assert.ok(defaultSpec.includes(`${DEFAULT_CUSTOM_THEMES_FOLDER}/<id>.json`));
	assert.ok(spec.includes('先交互、再确认、后生成'));
	assert.ok(spec.includes('【交互流程'));
	assert.ok(spec.includes('阶段 1 · 收集需求') && spec.includes('阶段 4 · 迭代'));
	assert.ok(spec.includes('不要直接生成'));
	assert.ok(spec.includes('在用户确认方案之前') && spec.includes('不要写入任何文件'));
	assert.ok(spec.includes('AskUserQuestion') && spec.includes('参考图片'));
	assert.ok(spec.indexOf('【交互流程') < spec.indexOf('【输出位置与格式】'));
	assert.ok(spec.includes('确认方案后，只产出一个合法 JSON 文件'));
	assert.ok(!spec.includes('请根据用户描述（或参考图）生成一个自定义主题 JSON 文件'));
	assert.ok(defaultSpec.includes('阶段 2 · 方案确认'));
});

test('openThemesFolder 三分支：openWithDefaultApp → showInFolder → 命令+revealInFolder，全失败返回 false', async () => {
	const { openThemesFolder } = await jiti.import('../src/ui/settings-tab/themes-folder-open.ts');
	const calls = [];
	const folder = { path: DEFAULT_CUSTOM_THEMES_FOLDER };
	const makeApp = (overrides) => ({
		vault: { getAbstractFileByPath: () => folder },
		...overrides,
	});

	// 1) openWithDefaultApp 成功
	calls.length = 0;
	let app = makeApp({
		openWithDefaultApp(path) {
			calls.push(`open:${path}`);
		},
		showInFolder(path) {
			calls.push(`show:${path}`);
		},
		commands: { executeCommandById: (id) => calls.push(`cmd:${id}`) },
	});
	assert.equal(await openThemesFolder(app, DEFAULT_CUSTOM_THEMES_FOLDER), true);
	assert.deepEqual(calls, [`open:${DEFAULT_CUSTOM_THEMES_FOLDER}`]);

	// 2) openWithDefaultApp 抛错 → showInFolder
	calls.length = 0;
	app = makeApp({
		openWithDefaultApp() {
			throw new Error('nope');
		},
		showInFolder(path) {
			calls.push(`show:${path}`);
		},
	});
	assert.equal(await openThemesFolder(app, DEFAULT_CUSTOM_THEMES_FOLDER), true);
	assert.deepEqual(calls, [`show:${DEFAULT_CUSTOM_THEMES_FOLDER}`]);

	// 3) 前两层失败 → 命令 + revealInFolder
	calls.length = 0;
	app = makeApp({
		openWithDefaultApp: () => { throw new Error('no open'); },
		showInFolder: () => { throw new Error('no show'); },
		commands: {
			executeCommandById(id) {
				calls.push(`cmd:${id}`);
				return true;
			},
		},
		internalPlugins: {
			getEnabledPluginById(id) {
				return {
					revealInFolder(target) {
						calls.push(`reveal:${id}:${target.path}`);
					},
				};
			},
		},
	});
	assert.equal(await openThemesFolder(app, DEFAULT_CUSTOM_THEMES_FOLDER), true);
	assert.deepEqual(calls, [
		'cmd:file-explorer:open',
		`reveal:file-explorer:${DEFAULT_CUSTOM_THEMES_FOLDER}`,
	]);

	// 4) 全失败 → false
	app = makeApp({
		openWithDefaultApp: () => { throw new Error('no open'); },
		showInFolder: () => { throw new Error('no show'); },
		commands: { executeCommandById: () => false },
	});
	assert.equal(await openThemesFolder(app, DEFAULT_CUSTOM_THEMES_FOLDER), false);

	// 移动端：不调用任何东西，返回 false
	Platform.isMobile = true;
	calls.length = 0;
	app = makeApp({
		openWithDefaultApp(path) {
			calls.push(`open:${path}`);
		},
	});
	assert.equal(await openThemesFolder(app, DEFAULT_CUSTOM_THEMES_FOLDER), false);
	assert.deepEqual(calls, []);
	Platform.isMobile = false;
});

test('Notice 桩可用（确保自检/按钮 Notice 路径可导入）', () => {
	assert.equal(typeof Notice, 'function');
});

test('动态 folderPath：切换路径后主题表/错误/Agent 规范跟随，事件过滤按新路径生效', async () => {
	const h = createHarness();
	h.loader.attach();
	h.loader.setReady(true);

	const folderA = '2-输出/我的主题A';
	const folderB = '2-输出/我的主题B';

	setFolder(h, folderA, {
		'theme-a.json': JSON.stringify(themeManifest({ id: 'theme-a', name: 'Theme A' })),
	});
	await h.loader.rescan();
	assert.deepEqual(h.loader.getThemes().map((t) => t.id), ['theme-a']);
	assert.equal(h.loader.getFolderPath(), folderA);
	assert.equal(h.loader.getErrors().length, 0);

	// 切到 B：仅 B 的主题与错误
	setFolder(h, folderB, {
		'theme-b.json': JSON.stringify(themeManifest({ id: 'theme-b', name: 'Theme B' })),
		'bad.json': '{ broken',
	});
	await h.loader.rescan();
	assert.deepEqual(h.loader.getThemes().map((t) => t.id), ['theme-b']);
	assert.deepEqual(h.loader.getErrors().map((e) => e.file), ['bad.json']);
	assert.equal(h.loader.getFolderPath(), folderB);
	assert.ok(
		h.loader
			.getAgentSpec({ folderPath: h.loader.getFolderPath() })
			.includes(`${folderB}/<id>.json`),
	);

	// 事件过滤：旧文件夹事件被忽略（不重扫），新文件夹事件触发重扫（+1）
	const baseline = h.state.readCalls;
	h.emit('create', new TFile(`${folderA}/new.json`));
	await delay(340);
	assert.equal(h.state.readCalls, baseline);

	h.emit('modify', new TFile(`${folderB}/theme-b.json`));
	await delay(340);
	// 新文件夹一次重扫会读取 B 里的两个文件（readCalls 按文件计）
	assert.equal(h.state.readCalls, baseline + 2);
});
