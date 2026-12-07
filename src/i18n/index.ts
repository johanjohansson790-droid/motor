import type { LanguageCode } from '../storage/database';
import { en } from './en';
import { sv } from './sv';

const DICTIONARIES = { sv, en } as const;

export type Dict = typeof sv | typeof en;

export function getDictionary(lang: LanguageCode): Dict {
  return DICTIONARIES[lang] ?? sv;
}

/** Resolves a dot-delimited translation key safely (e.g. 'challenges.euro6_13l.title'). */
export function tKey(lang: LanguageCode, key: string): string {
  const dict = getDictionary(lang) as unknown as Record<string, unknown>;
  const parts = key.split('.');
  let current: unknown = dict;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  return typeof current === 'string' ? current : key;
}
