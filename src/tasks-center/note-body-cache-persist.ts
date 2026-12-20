import { readCacheShard, writeCacheShard } from './task-file-cache-persist';

/**
 * 正文缓存的跨会话持久化层（[[Plan-20261220-094712]] M4）。
 *
 * 内存缓存本体与 serialize/hydrate 纯函数在 `note-body-cache.ts`；
 * 这里只放分片结构定义与路径解析，读写 IO 直接复用 `task-file-cache-persist.ts` 的
 * `readCacheShard` / `writeCacheShard`（异常吞掉降级冷读，不弹 Notice）。
 */
export const NOTE_BODY_CACHE_FILE_NAME = 'note-body-cache.json';

export interface PersistedNoteBodyCacheEntry {
	mtime: number;
	size: number;
	body: string;
}

export interface PersistedNoteBodyCache {
	version: number;
	savedAt: number;
	entries: Array<[string, PersistedNoteBodyCacheEntry]>;
}

/** 条目级脏数据判定：二元组、path 为 string、`mtime`/`size` 为数字、`body` 为 string。 */
export function isPersistedNoteBodyCacheEntry(
	value: unknown,
): value is [string, PersistedNoteBodyCacheEntry] {
	if (!Array.isArray(value) || value.length !== 2) {
		return false;
	}
	const pair: [unknown, unknown] = [value[0], value[1]];
	const [path, entry] = pair;
	if (typeof path !== 'string' || !entry || typeof entry !== 'object') {
		return false;
	}
	const candidate = entry as Partial<PersistedNoteBodyCacheEntry>;
	return (
		typeof candidate.mtime === 'number' &&
		typeof candidate.size === 'number' &&
		typeof candidate.body === 'string'
	);
}

export function getNoteBodyCachePath(pluginDir: string): string {
	return `${pluginDir.replace(/\/+$/g, '')}/${NOTE_BODY_CACHE_FILE_NAME}`;
}

export { readCacheShard, writeCacheShard };
