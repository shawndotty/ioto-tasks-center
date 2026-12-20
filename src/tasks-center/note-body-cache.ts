import type { TFile } from 'obsidian';

import {
	type PersistedNoteBodyCache,
	type PersistedNoteBodyCacheEntry,
	isPersistedNoteBodyCacheEntry,
} from './note-body-cache-persist';

export type { PersistedNoteBodyCache } from './note-body-cache-persist';

/**
 * 插件级正文内存缓存（[[Plan-20261220-094712]] M3/M4）。
 *
 * 笔记正文按 `(mtime, size)` 缓存，同一会话内反复开窗 / 切换项目 / 切换任务
 * 直接命中已读正文，避免重复 `cachedRead`。有界 LRU：单文件上限与总量上限
 * 保护内存；持久化纯函数在文件末尾（IO 接线在 main.ts 与 note-body-cache-persist.ts）。
 */

export const NOTE_BODY_CACHE_VERSION = 1;
const MAX_BODY_CHARS_PER_FILE = 256_000;
const MAX_TOTAL_BODY_CHARS = 4_000_000;
const MAX_CACHE_ENTRIES = 8000;

interface NoteBodyEntry {
	mtime: number;
	size: number;
	body: string;
}

const bodiesByPath = new Map<string, NoteBodyEntry>();
let totalChars = 0;
let dirty = false;

export function peekNoteBody(file: TFile): string | null {
	const entry = bodiesByPath.get(file.path);
	if (!entry) {
		return null;
	}
	if (entry.mtime !== file.stat.mtime || entry.size !== file.stat.size) {
		return null;
	}
	// 命中刷新 LRU 位置：Map 插入序即 LRU 顺序。
	bodiesByPath.delete(file.path);
	bodiesByPath.set(file.path, entry);
	return entry.body;
}

export function rememberNoteBody(file: TFile, body: string): void {
	if (body.length > MAX_BODY_CHARS_PER_FILE) {
		return;
	}
	const existing = bodiesByPath.get(file.path);
	if (existing) {
		bodiesByPath.delete(file.path);
		totalChars -= existing.body.length;
	}
	bodiesByPath.set(file.path, {
		mtime: file.stat.mtime,
		size: file.stat.size,
		body,
	});
	totalChars += body.length;
	dirty = true;
	evictToBudget();
}

function evictToBudget(): void {
	while (totalChars > MAX_TOTAL_BODY_CHARS && bodiesByPath.size > 0) {
		const oldest = bodiesByPath.keys().next().value;
		if (oldest === undefined) {
			break;
		}
		const entry = bodiesByPath.get(oldest);
		bodiesByPath.delete(oldest);
		if (entry) {
			totalChars -= entry.body.length;
		}
	}
}

export function isNoteBodyCacheDirty(): boolean {
	return dirty;
}

export function getNoteBodyCacheSize(): number {
	return bodiesByPath.size;
}

// --- 跨会话持久化（纯函数层，[[Plan-20261220-094712]] M4） ---
// IO 在 task-file-cache-persist.ts（经 note-body-cache-persist.ts 复用），由 main.ts 接线。

/** 导出当前缓存的可序列化分片：按路径过滤 + 总量截断（优先保留较新条目）。 */
export function serializeNoteBodyCache(
	isPathAllowed: (path: string) => boolean = () => true,
	maxChars: number = MAX_TOTAL_BODY_CHARS,
): PersistedNoteBodyCache {
	const cap = Math.max(0, Math.min(maxChars, MAX_TOTAL_BODY_CHARS));
	const entries: PersistedNoteBodyCache['entries'] = [];
	let chars = 0;
	for (const [path, entry] of [...bodiesByPath].reverse()) {
		if (!isPathAllowed(path)) {
			continue;
		}
		if (entry.body.length > MAX_BODY_CHARS_PER_FILE) {
			continue;
		}
		if (chars + entry.body.length > cap) {
			continue;
		}
		entries.push([
			path,
			{ mtime: entry.mtime, size: entry.size, body: entry.body },
		]);
		chars += entry.body.length;
	}
	entries.reverse();

	dirty = false;
	return {
		version: NOTE_BODY_CACHE_VERSION,
		savedAt: Date.now(),
		entries,
	};
}

/**
 * 从持久化分片回填内存缓存，返回载入条目数。
 * 版本不符 / entries 非数组（或超上限）→ 整表作废返回 0；单条脏数据跳过；
 * 载入时同样执行单文件上限与总量预算。语义上只是把「miss 后读盘」变成
 * 「hit 直接返回」，peek 的 (mtime, size) 新鲜度判定不变。
 */
export function hydrateNoteBodyCache(raw: unknown): number {
	dirty = false;
	if (!raw || typeof raw !== 'object') {
		return 0;
	}
	const payload = raw as Partial<PersistedNoteBodyCache>;
	if (
		payload.version !== NOTE_BODY_CACHE_VERSION ||
		!Array.isArray(payload.entries) ||
		payload.entries.length > MAX_CACHE_ENTRIES
	) {
		return 0;
	}

	const selected: Array<[string, PersistedNoteBodyCacheEntry]> = [];
	let chars = 0;
	// 从最新条目往前收敛：预算不足时先保热条目，再把顺序还原为 LRU 顺序。
	for (const item of [...payload.entries].reverse()) {
		if (!isPersistedNoteBodyCacheEntry(item)) {
			continue;
		}
		const [path, entry] = item;
		if (bodiesByPath.has(path)) {
			continue;
		}
		if (entry.body.length > MAX_BODY_CHARS_PER_FILE) {
			continue;
		}
		if (chars + entry.body.length > MAX_TOTAL_BODY_CHARS) {
			continue;
		}
		selected.push([path, entry]);
		chars += entry.body.length;
	}
	selected.reverse();
	for (const [path, entry] of selected) {
		bodiesByPath.set(path, {
			mtime: entry.mtime,
			size: entry.size,
			body: entry.body,
		});
	}
	totalChars += chars;
	evictToBudget();
	return selected.length;
}
