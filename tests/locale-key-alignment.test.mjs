import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });

const localeDir = fileURLToPath(new URL('../src/lang/locale/', import.meta.url));

// Discover locale files automatically so newly added languages are checked
// without editing this test. `en` acts as the canonical reference for keys;
// other locales pack only the translated values as an ordered string array
// aligned with Object.keys(en).
const localeFiles = readdirSync(localeDir).filter(
	(file) => file.endsWith('.ts') && !file.startsWith('index'),
);

const REFERENCE = 'en';

const locales = {};
for (const file of localeFiles) {
	const name = file.replace(/\.ts$/, '');
	locales[name] = (
		await jiti.import(`../src/lang/locale/${file}`)
	).default;
}

const referenceDict = locales[REFERENCE];
const referenceKeys = Object.keys(referenceDict ?? {});

test('locale directory is discovered with the reference language', () => {
	assert.ok(
		localeFiles.length >= 2,
		`expected at least 2 locale files, found ${localeFiles.length}`,
	);
	assert.ok(
		REFERENCE in locales,
		`"${REFERENCE}" locale must exist and act as the key reference`,
	);
	assert.equal(
		typeof referenceDict,
		'object',
		`"${REFERENCE}" locale must export a key -> value object`,
	);
	assert.ok(
		referenceDict !== null && !Array.isArray(referenceDict),
		`"${REFERENCE}" locale must export a plain key -> value object`,
	);
	assert.ok(
		referenceKeys.length > 0,
		`"${REFERENCE}" locale must declare at least one key`,
	);
});

// Core invariant: every non-reference locale exports an ordered array whose
// values align positionally with Object.keys(en). Length must match exactly;
// keys are never repeated per locale.
for (const name of Object.keys(locales)) {
	if (name === REFERENCE) continue;

	test(`locale "${name}" packs one value per "${REFERENCE}" key in key order`, () => {
		const values = locales[name];
		assert.ok(
			Array.isArray(values),
			`"${name}" locale must export an array of translated values aligned with "${REFERENCE}" keys, got ${typeof values}`,
		);
		assert.equal(
			values.length,
			referenceKeys.length,
			`Value count mismatch between "${name}" (${values.length}) and "${REFERENCE}" (${referenceKeys.length})`,
		);
	});
}

// Value sanity: every translation value should be a non-empty string so that
// the UI never renders an empty or non-string label.
test('every translation value is a non-empty string', () => {
	for (const [name, dict] of Object.entries(locales)) {
		if (name === REFERENCE) {
			for (const [key, value] of Object.entries(dict)) {
				assert.equal(
					typeof value,
					'string',
					`${name}.${key} should be a string, got ${typeof value}`,
				);
				assert.ok(
					value.trim().length > 0,
					`${name}.${key} should not be empty`,
				);
			}
			continue;
		}

		assert.ok(Array.isArray(dict), `"${name}" locale must export an array`);
		dict.forEach((value, index) => {
			const key = referenceKeys[index] ?? `#${index}`;
			assert.equal(
				typeof value,
				'string',
				`${name}[${index}] (${key}) should be a string, got ${typeof value}`,
			);
			assert.ok(
				value.trim().length > 0,
				`${name}[${index}] (${key}) should not be empty`,
			);
		});
	}
});
