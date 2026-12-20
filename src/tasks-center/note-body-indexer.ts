/**
 * 分批、可取消的正文索引器（[[Plan-20261220-123805]] M2）。
 *
 * 零 DOM、零 obsidian 运行时依赖：文件解析 / 读取 / 缓存全部由调用方注入，
 * 可在 `node --test` + jiti 下用伪造 `cachedRead` 单测取消与调度行为。
 *
 * 调度策略：
 * - 按块（默认 24 篇）切分，块内并发上限默认 6；
 * - 每个 worker 在每次 `readBody` 之前检查取消令牌，取消后立即停手；
 * - 块间通过 `yieldToMain`（默认 `setTimeout(0)`）让出主线程。
 */

export const BODY_INDEX_CHUNK_SIZE = 24;
export const BODY_INDEX_CONCURRENCY = 6;

export interface NoteBodyIndexOptions<F> {
	paths: readonly string[];
	/** 路径 → 可读文件句柄；返 null 表示跳过（非文件 / 非 md / 不存在）。 */
	resolveFile: (path: string) => F | null;
	/** 读共享缓存（命中则不再读盘）。 */
	peekBody: (file: F) => string | null;
	readBody: (file: F) => Promise<string>;
	isCancelled?: () => boolean;
	concurrency?: number;
	chunkSize?: number;
	/** 块间让出主线程；测试可注入同步实现。 */
	yieldToMain?: () => Promise<void>;
	/** 每拿到一篇正文（含缓存命中）时回调；取消后不再回调。 */
	onBody?: (path: string, body: string) => void;
}

function defaultYieldToMain(): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, 0);
	});
}

/** 索引正文：返回已读取的 path → body；取消时返回已收集的部分结果。 */
export async function indexNoteBodies<F>(
	options: NoteBodyIndexOptions<F>,
): Promise<Map<string, string>> {
	const { resolveFile, peekBody, readBody, onBody } = options;
	const isCancelled = options.isCancelled ?? (() => false);
	const concurrency = normalizePositive(options.concurrency, BODY_INDEX_CONCURRENCY);
	const chunkSize = normalizePositive(options.chunkSize, BODY_INDEX_CHUNK_SIZE);
	const yieldToMain = options.yieldToMain ?? defaultYieldToMain;
	const paths = [...new Set(options.paths)];
	const bodies = new Map<string, string>();
	if (paths.length === 0 || isCancelled()) {
		return bodies;
	}

	for (let chunkStart = 0; chunkStart < paths.length; chunkStart += chunkSize) {
		if (isCancelled()) {
			break;
		}
		const chunk = paths.slice(chunkStart, chunkStart + chunkSize);
		let cursor = 0;
		const runWorker = async (): Promise<void> => {
			while (!isCancelled()) {
				const index = cursor;
				cursor += 1;
				if (index >= chunk.length) {
					return;
				}
				const path = chunk[index] as string;
				const file = resolveFile(path);
				if (file === null) {
					continue;
				}
				const cached = peekBody(file);
				if (cached !== null) {
					bodies.set(path, cached);
					onBody?.(path, cached);
					continue;
				}
				if (isCancelled()) {
					return;
				}
				let body: string;
				try {
					body = await readBody(file);
				} catch {
					continue;
				}
				if (isCancelled()) {
					return;
				}
				bodies.set(path, body);
				onBody?.(path, body);
			}
		};
		const workers: Promise<void>[] = [];
		const workerCount = Math.min(concurrency, chunk.length);
		for (let i = 0; i < workerCount; i += 1) {
			workers.push(runWorker());
		}
		await Promise.all(workers);
		if (isCancelled()) {
			break;
		}
		if (chunkStart + chunkSize < paths.length) {
			await yieldToMain();
		}
	}
	return bodies;
}

function normalizePositive(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value) || value < 1) {
		return fallback;
	}
	return Math.max(1, Math.trunc(value));
}
