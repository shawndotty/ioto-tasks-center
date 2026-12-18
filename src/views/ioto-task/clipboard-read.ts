/**
 * 系统剪贴板文本读取适配层（[[Plan-20261218-092854]] §4.2）。
 *
 * 桌面优先 Electron 原生剪贴板（同步、不弹权限、不依赖焦点）；失败或移动端 /
 * popout 场景回落到 `navigator.clipboard.readText()`。统一返回状态联合，不抛出、
 * 不弹 Notice、不写盘、不打日志，由编排层决定提示。
 */

export type ClipboardReadResult =
	| { status: 'ok'; text: string }
	| { status: 'empty' }
	| { status: 'unavailable' };

function classifyClipboardText(value: unknown): ClipboardReadResult {
	if (typeof value !== 'string') {
		return { status: 'unavailable' };
	}
	return value.trim().length === 0
		? { status: 'empty' }
		: { status: 'ok', text: value };
}

/** 桌面 Electron 原生剪贴板读取；不可用 / 抛错返回 null 以触发回落。 */
function readElectronClipboardText(): ClipboardReadResult | null {
	try {
		// 渲染进程 `require('electron')` 可用（nodeIntegration 开启，同 task-view-export-image.ts）；
		// 移动端没有 `require`，整段包在 try 里，抛错即回落。
		/* eslint-disable no-undef, @typescript-eslint/no-require-imports */
		const electron = require('electron') as {
			clipboard?: { readText?: () => string };
		};
		/* eslint-enable no-undef, @typescript-eslint/no-require-imports */
		const clipboard = electron?.clipboard;
		const readText = clipboard?.readText;
		if (typeof readText !== 'function') {
			return null;
		}
		const text = readText.call(clipboard);
		if (typeof text !== 'string') {
			return null;
		}
		return classifyClipboardText(text);
	} catch {
		return null;
	}
}

function clipboardNavigators(): Array<Navigator | undefined> {
	const result: Array<Navigator | undefined> = [];
	let activeWin: Window | null = null;
	try {
		activeWin =
			typeof activeWindow === 'undefined' ? null : activeWindow;
	} catch {
		activeWin = null;
	}
	if (activeWin?.navigator) {
		result.push(activeWin.navigator);
	}
	let globalNav: Navigator | undefined;
	try {
		globalNav = typeof navigator === 'undefined' ? undefined : navigator;
	} catch {
		globalNav = undefined;
	}
	if (globalNav && globalNav !== activeWin?.navigator) {
		result.push(globalNav);
	}
	return result;
}

/** 读取剪贴板文本：桌面 Electron 优先，移动 / popout / 失败回落 navigator。 */
export async function readClipboardText(): Promise<ClipboardReadResult> {
	const electronResult = readElectronClipboardText();
	if (electronResult !== null) {
		return electronResult;
	}

	for (const nav of clipboardNavigators()) {
		const clipboard = nav?.clipboard;
		if (!clipboard || typeof clipboard.readText !== 'function') {
			continue;
		}
		try {
			const text = await clipboard.readText();
			return classifyClipboardText(text);
		} catch {
			// 权限拒绝 / 焦点丢失：继续尝试下一个候选，最终归入 unavailable
		}
	}

	return { status: 'unavailable' };
}
