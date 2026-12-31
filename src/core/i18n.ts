import type { Language } from './types';

export type StringTable = Record<string, string>;

/**
 * Text lookup. Each module registers the strings it owns, in English and Hindi.
 * Missing Hindi falls back to English; a missing key shows the key itself so it
 * is easy to spot in a screenshot.
 */
export class I18n {
  language: Language = 'en';
  private tables: Record<Language, StringTable> = { en: {}, hi: {} };

  register(language: Language, table: StringTable): void {
    Object.assign(this.tables[language], table);
  }

  has(key: string): boolean {
    return key in this.tables.en || key in this.tables.hi;
  }

  t(key: string, params?: Record<string, string | number>): string {
    let text = this.tables[this.language]?.[key] ?? this.tables.en[key] ?? key;
    if (params) {
      for (const name of Object.keys(params)) {
        text = text.split(`{${name}}`).join(String(params[name]));
      }
    }
    return text;
  }
}
