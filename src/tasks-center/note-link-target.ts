/**
 * 标题链接 / Block 链接目标构造的纯函数层（[[Plan-20261218-102324]] §4.1）。
 *
 * 零 DOM / 零 `obsidian` 运行时依赖，`jiti` 可直导。
 */

/** 与 Obsidian / Copy Block Link 等价的标题链接非法字符集。 */
const ILLEGAL_HEADING_CHARS = /[!"#$%&()*+,.:;<=>?@^`{|}~/[\]\\]/g;

const TRAILING_BLOCK_ID = /\s+\^([A-Za-z0-9-]+)\s*$/;

const BLOCK_ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const BLOCK_ID_LENGTH = 6;

const NEWLINE_BLOCK_ID_TYPES: ReadonlySet<string> = new Set([
	'blockquote',
	'code',
	'table',
	'comment',
	'footnoteDefinition',
]);

export interface StrippedBlockId {
	text: string;
	blockId: string | null;
}

/** 把会破坏标题链接的字符替换为空格、压缩连续空白并 trim。 */
export function sanitizeHeadingForLink(heading: string): string {
	return heading
		.replace(ILLEGAL_HEADING_CHARS, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** 剥离文本行尾的 `^block-id`（含前置空白与尾部空白）。 */
export function stripTrailingBlockId(text: string): StrippedBlockId {
	const match = TRAILING_BLOCK_ID.exec(text);
	if (!match) {
		return { text: text.trim(), blockId: null };
	}
	const start = match.index ?? 0;
	return {
		text: text.slice(0, start).trim(),
		blockId: match[1] ?? null,
	};
}

/** 构造标题 wikilink（标题先剥离行尾 Block ID 再清洗）。 */
export function buildHeadingWikilink(
	linktext: string,
	heading: string,
): string {
	const { text } = stripTrailingBlockId(heading);
	return `[[${linktext}#${sanitizeHeadingForLink(text)}]]`;
}

/** 构造 Block 引用 wikilink。 */
export function buildBlockWikilink(linktext: string, blockId: string): string {
	return `[[${linktext}#^${blockId}]]`;
}

/** 构造普通文件链接 wikilink（不嵌图、不加别名）。 */
export function buildFileWikilink(linktext: string): string {
	return `[[${linktext}]]`;
}

/** 生成 6 位小写 base36 Block ID；与已有集合冲突时重试。 */
export function generateBlockId(
	existingIds: ReadonlySet<string>,
	random: () => number = Math.random,
): string {
	for (;;) {
		let id = '';
		for (let index = 0; index < BLOCK_ID_LENGTH; index += 1) {
			const raw = Math.floor(random() * BLOCK_ID_ALPHABET.length);
			const offset = Math.min(
				BLOCK_ID_ALPHABET.length - 1,
				Math.max(0, raw),
			);
			id += BLOCK_ID_ALPHABET[offset];
		}
		if (!existingIds.has(id)) {
			return id;
		}
	}
}

/** 引用 / 代码 / 表格 / 注释 / 脚注块需另起一行写 `^id`。 */
export function shouldInsertBlockIdOnNewLine(
	blockType: string | undefined,
): boolean {
	return blockType !== undefined && NEWLINE_BLOCK_ID_TYPES.has(blockType);
}

/** 依据块类型返回 ` ^id` 或 `\n\n^id`。 */
export function buildBlockIdSuffix(
	blockId: string,
	blockType: string | undefined,
): string {
	return shouldInsertBlockIdOnNewLine(blockType)
		? `\n\n^${blockId}`
		: ` ^${blockId}`;
}

/** 统计与给定标题归一化后同名的标题数量（>1 即重复标题）。 */
export function countMatchingHeadings(
	headings: readonly { heading: string }[],
	heading: string,
): number {
	const target = sanitizeHeadingForLink(
		stripTrailingBlockId(heading).text,
	);
	let count = 0;
	for (const item of headings) {
		const candidate = sanitizeHeadingForLink(
			stripTrailingBlockId(item.heading).text,
		);
		if (candidate === target) {
			count += 1;
		}
	}
	return count;
}
