import { describe, expect, it } from 'vitest';
import { getDictionary, tKey } from '../../src/i18n';
import { en } from '../../src/i18n/en';
import { sv } from '../../src/i18n/sv';
import { ENGINEERING_CHALLENGES } from '../../src/sim/challenges/challenges';
import { REFERENCE_ENGINES } from '../../src/sim/presets/referenceEngines';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectLeafEntries(
  node: unknown,
  prefix = '',
): Array<{ path: string; value: string }> {
  if (typeof node === 'string') {
    return [{ path: prefix, value: node }];
  }
  if (Array.isArray(node)) {
    return node.flatMap((item, idx) =>
      collectLeafEntries(item, `${prefix}[${idx}]`),
    );
  }
  if (isPlainObject(node)) {
    return Object.keys(node)
      .sort()
      .flatMap((key) =>
        collectLeafEntries(node[key], prefix ? `${prefix}.${key}` : key),
      );
  }
  throw new Error(`Unexpected i18n node type at "${prefix}": ${typeof node}`);
}

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((m) => m[1]!)
    .sort();
}

function assertRecursiveKeyParity(
  svNode: unknown,
  enNode: unknown,
  path = 'root',
): void {
  if (typeof svNode === 'string' && typeof enNode === 'string') {
    expect(svNode.trim().length, `Empty SV string at ${path}`).toBeGreaterThan(0);
    expect(enNode.trim().length, `Empty EN string at ${path}`).toBeGreaterThan(0);
    expect(
      extractPlaceholders(enNode),
      `Placeholder mismatch between SV and EN at ${path}`,
    ).toEqual(extractPlaceholders(svNode));
    return;
  }

  if (Array.isArray(svNode) && Array.isArray(enNode)) {
    expect(
      enNode.length,
      `Array length mismatch between SV and EN at ${path}`,
    ).toBe(svNode.length);
    for (let i = 0; i < svNode.length; i++) {
      assertRecursiveKeyParity(svNode[i], enNode[i], `${path}[${i}]`);
    }
    return;
  }

  if (isPlainObject(svNode) && isPlainObject(enNode)) {
    const svKeys = Object.keys(svNode).sort();
    const enKeys = Object.keys(enNode).sort();
    expect(enKeys, `Key mismatch at ${path}`).toEqual(svKeys);
    for (const key of svKeys) {
      assertRecursiveKeyParity(
        svNode[key],
        enNode[key],
        path === 'root' ? key : `${path}.${key}`,
      );
    }
    return;
  }

  throw new Error(
    `Type mismatch between SV (${Array.isArray(svNode) ? 'array' : typeof svNode}) and EN (${Array.isArray(enNode) ? 'array' : typeof enNode}) at ${path}`,
  );
}

describe('i18n SV / EN Dictionary Parity & Completeness', () => {
  it('maintains 100% recursive key parity, array lengths, placeholders, and non-empty strings between sv and en', () => {
    assertRecursiveKeyParity(sv, en);

    const svLeaves = collectLeafEntries(sv);
    const enLeaves = collectLeafEntries(en);
    expect(enLeaves.length).toBe(svLeaves.length);
    expect(svLeaves.length).toBeGreaterThan(450);

    for (const entry of svLeaves) {
      expect(entry.value.trim(), `SV empty value at ${entry.path}`).not.toBe('');
    }
    for (const entry of enLeaves) {
      expect(entry.value.trim(), `EN empty value at ${entry.path}`).not.toBe('');
    }
  });

  it('includes complete SV and EN description & inspiration entries for all 8 REFERENCE_ENGINES presets', () => {
    expect(REFERENCE_ENGINES).toHaveLength(8);

    const expectedPresetIds = REFERENCE_ENGINES.map((engine) => engine.id).sort();
    const svPresetIds = Object.keys(sv.library.presets).sort();
    const enPresetIds = Object.keys(en.library.presets).sort();

    expect(svPresetIds).toEqual(expectedPresetIds);
    expect(enPresetIds).toEqual(expectedPresetIds);

    for (const engine of REFERENCE_ENGINES) {
      const svPreset = sv.library.presets[engine.id as keyof typeof sv.library.presets];
      const enPreset = en.library.presets[engine.id as keyof typeof en.library.presets];

      expect(svPreset, `Missing SV preset copy for ${engine.id}`).toBeDefined();
      expect(enPreset, `Missing EN preset copy for ${engine.id}`).toBeDefined();
      expect(svPreset.description.trim().length).toBeGreaterThan(10);
      expect(svPreset.inspiration.trim().length).toBeGreaterThan(10);
      expect(enPreset.description.trim().length).toBeGreaterThan(10);
      expect(enPreset.inspiration.trim().length).toBeGreaterThan(10);
    }
  });

  it('resolves all engineering challenge keys and dictionary selectors cleanly in both languages', () => {
    expect(getDictionary('sv')).toBe(sv);
    expect(getDictionary('en')).toBe(en);

    for (const challenge of ENGINEERING_CHALLENGES) {
      for (const lang of ['sv', 'en'] as const) {
        expect(tKey(lang, challenge.titleKey)).not.toBe(challenge.titleKey);
        expect(tKey(lang, challenge.subtitleKey)).not.toBe(challenge.subtitleKey);
        expect(tKey(lang, challenge.descriptionKey)).not.toBe(challenge.descriptionKey);
      }
    }
  });
});
