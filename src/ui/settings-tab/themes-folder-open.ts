/**
 * 「打开主题文件夹」的桌面/移动端降级链（[[Plan-20261229-203621]] D3/S2）。
 *
 * 桌面：app.openWithDefaultApp → app.showInFolder → 核心 file-explorer
 * 命令 `executeCommandById('file-explorer:open')` + `revealInFolder`；
 * 移动端不调用（返回 false，由设置页弹 Notice 展示路径）。全程 try/catch，失败返回 false。
 */

import { Platform, type App } from 'obsidian';

interface ThemesFolderAppLike {
	openWithDefaultApp?: (path: string) => unknown;
	showInFolder?: (path: string) => unknown;
	commands?: {
		executeCommandById?: (id: string) => unknown;
	};
	internalPlugins?: {
		getEnabledPluginById?: (id: string) => unknown;
	};
	vault: {
		getAbstractFileByPath: (path: string) => unknown;
	};
}

export async function openThemesFolder(
	app: App,
	folderPath: string,
): Promise<boolean> {
	if (Platform.isMobile) return false;
	const appLike = app as unknown as ThemesFolderAppLike;

	if (typeof appLike.openWithDefaultApp === 'function') {
		try {
			const result = await Promise.resolve(
				appLike.openWithDefaultApp.call(appLike, folderPath),
			);
			if (result !== false) return true;
		} catch {
			// 降级到下一层
		}
	}

	if (typeof appLike.showInFolder === 'function') {
		try {
			const result = await Promise.resolve(
				appLike.showInFolder.call(appLike, folderPath),
			);
			if (result !== false) return true;
		} catch {
			// 降级到下一层
		}
	}

	try {
		const ran = await Promise.resolve(
			appLike.commands?.executeCommandById?.('file-explorer:open'),
		);
		if (ran === false) return false;
		const folder = appLike.vault.getAbstractFileByPath(folderPath);
		if (!folder) return false;
		const plugin = appLike.internalPlugins?.getEnabledPluginById?.(
			'file-explorer',
		) as { revealInFolder?: (file: unknown) => unknown } | null | undefined;
		const reveal = plugin?.revealInFolder;
		if (typeof reveal !== 'function') return false;
		await Promise.resolve(reveal.call(plugin, folder));
		return true;
	} catch {
		return false;
	}
}
