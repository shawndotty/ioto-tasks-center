import { moment } from 'obsidian';
import { getCurrentLang } from '../lang/helpter';

export const DEFAULT_DATE_TASK_DATE_FORMAT = 'YYYY-MM-DD';

// 跨年周任务归属（[[Coding Plan-20261230-225353]]）：
// moment 的 YYYY 是「日历年」、WW/W 是「ISO 周」；含周 token 时把未转义的 YYYY/YY 换成
// ISO 周历年份 GGGG/GG（小写周 token 对应 gggg/gg）；[...] 转义段与无周 token 的格式原样返回。
// ⚠️ 三处消费者（IOTO 框架脚本 / ioto-settings / 本插件）各一份同构实现。
export function normalizeTDLDateFormat(format: string): string {
	if (typeof format !== 'string' || !format) return format;
	const RE = /\[[^\]]*\]|YYYY|GGGG|YY|GG|WW|W|ww|w/g;
	const tokens = format.match(RE) || [];
	const hasIsoWeek = tokens.some((t) => t === 'WW' || t === 'W');
	const hasLocaleWeek = tokens.some((t) => t === 'ww' || t === 'w');
	if (!hasIsoWeek && !hasLocaleWeek) return format;
	return format.replace(RE, (t) => {
		if (t.startsWith('[')) return t;
		if (hasIsoWeek) {
			if (t === 'YYYY') return 'GGGG';
			if (t === 'YY') return 'GG';
		}
		if (hasLocaleWeek) {
			if (t === 'YYYY') return 'gggg';
			if (t === 'YY') return 'gg';
		}
		return t;
	});
}

export function normalizeDateTaskDateFormat(format: string): string {
	const normalized = format.trim();
	if (!normalized) return DEFAULT_DATE_TASK_DATE_FORMAT;
	return normalizeTDLDateFormat(normalized);
}

export function formatDateByPattern(date: Date, format: string): string {
	const effectiveFormat = normalizeDateTaskDateFormat(format);
	return moment(date).locale(getCurrentLang()).format(effectiveFormat);
}
