/**
 * 笔记展示名推导（[[Plan-20261220-101658]] M1）。
 *
 * 🔴 零 DOM、零 obsidian 运行时依赖：语义与 ioto-dashboard `data/note-source.ts`
 *    的 `firstAlias` 对齐，可被 UI 与视图共同引用并用 `node --test` + jiti 单测。
 */

/** 首个别名：语义与 ioto-dashboard `data/note-source.ts` 的 firstAlias 对齐。 */
export function firstAlias(
	frontmatter: Record<string, unknown> | undefined,
): string | undefined {
	const value = frontmatter?.['aliases'];
	if (Array.isArray(value)) {
		for (const item of value) {
			if (typeof item === 'string' && item.trim()) {
				return item.trim();
			}
		}
		return undefined;
	}
	if (typeof value === 'string' && value.trim()) {
		return value.trim();
	}
	return undefined;
}

export interface NoteNameLines {
	/** 第一行：有有效别名时为首别名，否则原名。 */
	primary: string;
	/** 第二行：仅当首别名与原名不同时才有值（原名）。 */
	secondary?: string;
}

/** 纯展示推导：不改 title 语义，无别名 / 别名等于原名时保持单行。 */
export function resolveNoteNameLines(
	originalName: string,
	alias: string | undefined,
): NoteNameLines {
	const trimmed = alias?.trim();
	if (!trimmed || trimmed === originalName) {
		return { primary: originalName };
	}
	return { primary: trimmed, secondary: originalName };
}
