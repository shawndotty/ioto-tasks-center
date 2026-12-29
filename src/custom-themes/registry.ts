/**
 * 合法自定义主题的纯内存表（零 obsidian 依赖）。
 *
 * `appearance-style.ts` 只读取本表的 `getBase()` 来决定 `is-<base>` 类，
 * 不引入 `loader.ts`，避免值级依赖环（[[Plan-20261229-194827]] §2.2）。
 */

import type { BuiltinAppearanceStyle, CustomThemeManifest } from './schema';

export interface RegisteredTheme {
	manifest: CustomThemeManifest;
	compiledCss: string;
	/** 主题文件原文，供设置页「导出当前主题 JSON」。 */
	rawJson: string;
}

export class CustomThemeRegistry {
	private readonly entries = new Map<string, RegisteredTheme>();

	replaceAll(items: RegisteredTheme[]): void {
		this.entries.clear();
		for (const item of items) {
			this.entries.set(item.manifest.id, item);
		}
	}

	get(id: string): RegisteredTheme | undefined {
		return this.entries.get(id);
	}

	getBase(id: string): BuiltinAppearanceStyle | null {
		return this.entries.get(id)?.manifest.base ?? null;
	}

	list(): CustomThemeManifest[] {
		return [...this.entries.values()]
			.map((item) => item.manifest)
			.sort((a, b) => a.id.localeCompare(b.id));
	}

	entriesList(): RegisteredTheme[] {
		return [...this.entries.values()].sort((a, b) =>
			a.manifest.id.localeCompare(b.manifest.id),
		);
	}

	has(id: string): boolean {
		return this.entries.has(id);
	}

	clear(): void {
		this.entries.clear();
	}
}

/** 全局单例：loader 写入、appearance-style / UI 只读。 */
export const customThemeRegistry = new CustomThemeRegistry();
