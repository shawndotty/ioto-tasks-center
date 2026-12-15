import {
	createEntryTemplateId,
	isEntryTemplateValid,
	normalizeEntryTemplate,
	type TaskEntryTemplate,
} from './task-entry-template';
import {
	createBatchTemplateId,
	isBatchTemplateValid,
	normalizeBatchTemplate,
	type BatchTaskTemplate,
} from './batch-task-template';

export const TEMPLATE_BUNDLE_FORMAT = 'ioto-tasks-center-templates';
export const TEMPLATE_BUNDLE_VERSION = 1;
export const MAX_TEMPLATE_IMPORT_BYTES = 5 * 1024 * 1024;

export type TemplateBundleKind = 'entry' | 'batch';
export type TemplateUnion = TaskEntryTemplate | BatchTaskTemplate;

interface SerializedEntryTemplate {
	id: string;
	name: string;
	description?: string;
	content: string;
	projects: string[];
}

interface SerializedBatchTemplate {
	id: string;
	name: string;
	levelTaskTypes: BatchTaskTemplate['levelTaskTypes'];
	listContent: string;
	projects: string[];
}

interface TemplateBundle {
	format: typeof TEMPLATE_BUNDLE_FORMAT;
	version: typeof TEMPLATE_BUNDLE_VERSION;
	kind: TemplateBundleKind;
	exportedAt: string;
	templates: Array<SerializedEntryTemplate | SerializedBatchTemplate>;
}

function serializeEntryTemplate(
	template: TaskEntryTemplate,
): SerializedEntryTemplate {
	const description = template.description;
	return {
		id: template.id,
		name: template.name,
		...(description ? { description } : {}),
		content: template.content,
		projects: [...template.projects],
	};
}

function serializeBatchTemplate(
	template: BatchTaskTemplate,
): SerializedBatchTemplate {
	return {
		id: template.id,
		name: template.name,
		levelTaskTypes: [...template.levelTaskTypes],
		listContent: template.listContent,
		projects: [...template.projects],
	};
}

export function selectTemplatesForExport<T>(
	templates: T[],
	selectedIndices: number[],
): T[] {
	const selected = new Set<number>();
	for (const index of selectedIndices) {
		if (
			!Number.isInteger(index) ||
			index < 0 ||
			index >= templates.length
		) {
			continue;
		}
		selected.add(index);
	}
	return templates.filter((_, index) => selected.has(index));
}

export function serializeTemplateBundle(
	kind: TemplateBundleKind,
	templates: TemplateUnion[],
	now: Date = new Date(),
): string {
	const bundleTemplates =
		kind === 'entry'
			? (templates as TaskEntryTemplate[]).map(serializeEntryTemplate)
			: (templates as BatchTaskTemplate[]).map(serializeBatchTemplate);
	const bundle: TemplateBundle = {
		format: TEMPLATE_BUNDLE_FORMAT,
		version: TEMPLATE_BUNDLE_VERSION,
		kind,
		exportedAt: now.toISOString(),
		templates: bundleTemplates,
	};
	return `${JSON.stringify(bundle, null, 2)}\n`;
}

function padTwoDigits(value: number): string {
	return String(value).padStart(2, '0');
}

export function getTemplateExportFilename(
	kind: TemplateBundleKind,
	now: Date = new Date(),
): string {
	const stamp = `${now.getFullYear()}${padTwoDigits(now.getMonth() + 1)}${padTwoDigits(now.getDate())}-${padTwoDigits(now.getHours())}${padTwoDigits(now.getMinutes())}${padTwoDigits(now.getSeconds())}`;
	const label = kind === 'entry' ? 'entry' : 'batch';
	return `ioto-tasks-center-${label}-templates-${stamp}.json`;
}

export type TemplateImportParseError =
	| 'emptyFile'
	| 'tooLarge'
	| 'invalidJson'
	| 'invalidRoot'
	| 'formatMismatch'
	| 'kindMismatch'
	| 'unsupportedVersion'
	| 'emptyTemplates';

export type ParseTemplateImportResult =
	| { ok: true; rawTemplates: unknown[] }
	| { ok: false; error: TemplateImportParseError };

function sniffRawArrayKind(items: unknown[]): TemplateBundleKind | null {
	let sawEntry = false;
	let sawBatch = false;
	for (const item of items) {
		if (!item || typeof item !== 'object') {
			continue;
		}
		const record = item as Record<string, unknown>;
		if (
			'listContent' in record ||
			'levelTaskTypes' in record ||
			'taskType' in record
		) {
			sawBatch = true;
		}
		if ('content' in record) {
			sawEntry = true;
		}
	}
	if (sawBatch && !sawEntry) {
		return 'batch';
	}
	if (sawEntry && !sawBatch) {
		return 'entry';
	}
	return null;
}

export function parseTemplateImport(
	kind: TemplateBundleKind,
	rawText: string,
): ParseTemplateImportResult {
	if (typeof rawText !== 'string' || rawText.trim().length === 0) {
		return { ok: false, error: 'emptyFile' };
	}
	if (rawText.length > MAX_TEMPLATE_IMPORT_BYTES) {
		return { ok: false, error: 'tooLarge' };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		return { ok: false, error: 'invalidJson' };
	}

	if (Array.isArray(parsed)) {
		if (parsed.length === 0) {
			return { ok: false, error: 'emptyTemplates' };
		}
		const sniffedKind = sniffRawArrayKind(parsed);
		if (sniffedKind !== kind) {
			return { ok: false, error: 'kindMismatch' };
		}
		return { ok: true, rawTemplates: parsed };
	}

	if (!parsed || typeof parsed !== 'object') {
		return { ok: false, error: 'invalidRoot' };
	}

	const bundle = parsed as Record<string, unknown>;
	if (bundle.format !== TEMPLATE_BUNDLE_FORMAT) {
		return { ok: false, error: 'formatMismatch' };
	}
	if (bundle.kind !== kind) {
		return { ok: false, error: 'kindMismatch' };
	}
	if (bundle.version !== TEMPLATE_BUNDLE_VERSION) {
		return { ok: false, error: 'unsupportedVersion' };
	}
	if (!Array.isArray(bundle.templates)) {
		return { ok: false, error: 'invalidRoot' };
	}
	if (bundle.templates.length === 0) {
		return { ok: false, error: 'emptyTemplates' };
	}
	return { ok: true, rawTemplates: bundle.templates };
}

export interface TemplateImportIssue {
	index: number;
	name: string;
}

export interface TemplateImportRename {
	index: number;
	from: string;
	to: string;
}

export interface TemplateImportPlan<T> {
	kind: TemplateBundleKind;
	templates: T[];
	incoming: T[];
	added: number;
	skippedDuplicates: number;
	skippedDuplicateItems: TemplateImportIssue[];
	renamed: TemplateImportRename[];
	invalid: TemplateImportIssue[];
	missingProjects: string[];
}

export interface TemplateImportPlanFailure {
	ok: false;
	error: 'emptyTemplates';
	skippedDuplicates: number;
	skippedDuplicateItems: TemplateImportIssue[];
	invalid: TemplateImportIssue[];
}

export type BuildTemplateImportPlanResult<T> =
	| { ok: true; plan: TemplateImportPlan<T> }
	| TemplateImportPlanFailure;

interface TemplateImportPlanOptions {
	availableProjects: string[];
	duplicateSuffix: string;
}

type TransferableTemplate = {
	id: string;
	name: string;
	projects: string[];
};

interface MergeTemplateSpec<T extends TransferableTemplate> {
	createId: () => string;
	normalize: (input: unknown) => T | null;
	isValid: (template: T) => boolean;
	areEqual: (left: T, right: T) => boolean;
	setId: (template: T, id: string) => T;
	setName: (template: T, name: string) => T;
}

function extractRawName(raw: unknown): string {
	if (!raw || typeof raw !== 'object') {
		return '';
	}
	const name = (raw as { name?: unknown }).name;
	return typeof name === 'string' ? name.trim() : '';
}

function areProjectListsEqual(left: string[], right: string[]): boolean {
	if (left.length !== right.length) {
		return false;
	}
	const sortedLeft = [...left].sort();
	const sortedRight = [...right].sort();
	return sortedLeft.every((project, index) => project === sortedRight[index]);
}

function areEntryTemplatesEqual(
	left: TaskEntryTemplate,
	right: TaskEntryTemplate,
): boolean {
	return (
		left.id === right.id &&
		left.name === right.name &&
		(left.description ?? '') === (right.description ?? '') &&
		left.content === right.content &&
		areProjectListsEqual(left.projects, right.projects)
	);
}

function areLevelTaskTypesEqual(
	left: BatchTaskTemplate['levelTaskTypes'],
	right: BatchTaskTemplate['levelTaskTypes'],
): boolean {
	if (left.length !== right.length) {
		return false;
	}
	return left.every((type, index) => type === right[index]);
}

function areBatchTemplatesEqual(
	left: BatchTaskTemplate,
	right: BatchTaskTemplate,
): boolean {
	return (
		left.id === right.id &&
		left.name === right.name &&
		areLevelTaskTypesEqual(left.levelTaskTypes, right.levelTaskTypes) &&
		left.listContent === right.listContent &&
		areProjectListsEqual(left.projects, right.projects)
	);
}

function collectMissingProjects<T extends TransferableTemplate>(
	templates: T[],
	availableProjects: string[],
): string[] {
	if (availableProjects.length === 0) {
		return [];
	}
	const available = new Set(availableProjects);
	const missing: string[] = [];
	const seen = new Set<string>();
	for (const template of templates) {
		for (const project of template.projects) {
			if (available.has(project) || seen.has(project)) {
				continue;
			}
			seen.add(project);
			missing.push(project);
		}
	}
	return missing;
}

function buildImportPlan<T extends TransferableTemplate>(
	kind: TemplateBundleKind,
	rawTemplates: unknown[],
	existing: T[],
	options: TemplateImportPlanOptions,
	spec: MergeTemplateSpec<T>,
): BuildTemplateImportPlanResult<T> {
	const incoming: T[] = [];
	const invalid: TemplateImportIssue[] = [];
	const renamed: TemplateImportRename[] = [];
	const skippedDuplicateItems: TemplateImportIssue[] = [];

	const pool: T[] = [...existing];
	const poolIds = new Set<string>(existing.map((template) => template.id));
	const poolNames = new Set<string>(existing.map((template) => template.name));

	for (let index = 0; index < rawTemplates.length; index += 1) {
		const raw = rawTemplates[index];
		const rawName = extractRawName(raw);
		const normalized = spec.normalize(raw);
		if (!normalized || !spec.isValid(normalized)) {
			invalid.push({
				index,
				name: rawName || (normalized ? normalized.name : ''),
			});
			continue;
		}

		const sameId = pool.find((template) => template.id === normalized.id);
		if (sameId && spec.areEqual(normalized, sameId)) {
			skippedDuplicateItems.push({ index, name: normalized.name });
			continue;
		}

		let next = normalized;
		if (poolIds.has(next.id)) {
			let newId = spec.createId();
			while (poolIds.has(newId)) {
				newId = spec.createId();
			}
			next = spec.setId(next, newId);
			poolIds.add(newId);
		} else {
			poolIds.add(next.id);
		}

		if (poolNames.has(next.name)) {
			const baseName = `${next.name}${options.duplicateSuffix}`;
			let candidate = baseName;
			let counter = 2;
			while (poolNames.has(candidate)) {
				candidate = `${baseName} ${counter}`;
				counter += 1;
			}
			renamed.push({ index, from: next.name, to: candidate });
			next = spec.setName(next, candidate);
		}
		poolNames.add(next.name);
		pool.push(next);
		incoming.push(next);
	}

	if (incoming.length === 0) {
		return {
			ok: false,
			error: 'emptyTemplates',
			skippedDuplicates: skippedDuplicateItems.length,
			skippedDuplicateItems,
			invalid,
		};
	}

	return {
		ok: true,
		plan: {
			kind,
			templates: [...existing, ...incoming],
			incoming,
			added: incoming.length,
			skippedDuplicates: skippedDuplicateItems.length,
			skippedDuplicateItems,
			renamed,
			invalid,
			missingProjects: collectMissingProjects(
				incoming,
				options.availableProjects,
			),
		},
	};
}

const ENTRY_TEMPLATE_SPEC: MergeTemplateSpec<TaskEntryTemplate> = {
	createId: createEntryTemplateId,
	normalize: normalizeEntryTemplate,
	isValid: isEntryTemplateValid,
	areEqual: areEntryTemplatesEqual,
	setId: (template, id) => ({ ...template, id }),
	setName: (template, name) => ({ ...template, name }),
};

const BATCH_TEMPLATE_SPEC: MergeTemplateSpec<BatchTaskTemplate> = {
	createId: createBatchTemplateId,
	normalize: normalizeBatchTemplate,
	isValid: isBatchTemplateValid,
	areEqual: areBatchTemplatesEqual,
	setId: (template, id) => ({ ...template, id }),
	setName: (template, name) => ({ ...template, name }),
};

export function buildEntryTemplateImportPlan(
	rawTemplates: unknown[],
	existing: TaskEntryTemplate[],
	options: TemplateImportPlanOptions,
): BuildTemplateImportPlanResult<TaskEntryTemplate> {
	return buildImportPlan(
		'entry',
		rawTemplates,
		existing,
		options,
		ENTRY_TEMPLATE_SPEC,
	);
}

export function buildBatchTemplateImportPlan(
	rawTemplates: unknown[],
	existing: BatchTaskTemplate[],
	options: TemplateImportPlanOptions,
): BuildTemplateImportPlanResult<BatchTaskTemplate> {
	return buildImportPlan(
		'batch',
		rawTemplates,
		existing,
		options,
		BATCH_TEMPLATE_SPEC,
	);
}
