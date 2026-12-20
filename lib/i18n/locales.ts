export const SUPPORTED_LOCALES = [
  'en',
  'zh_CN',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'it',
  'pt_BR',
  'ru',
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type UiLanguage = 'auto' | SupportedLocale;

export const DEFAULT_LOCALE: SupportedLocale = 'en';
export const DEFAULT_UI_LANGUAGE: UiLanguage = 'auto';

/** Native names shown in the language picker (never translated). */
export const LOCALE_ENDONYMS: Readonly<Record<SupportedLocale, string>> = {
  en: 'English',
  zh_CN: '简体中文',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  pt_BR: 'Português (Brasil)',
  ru: 'Русский',
};

export const UI_LANGUAGE_OPTIONS: readonly UiLanguage[] = ['auto', ...SUPPORTED_LOCALES];

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return (
    typeof value === 'string' &&
    (SUPPORTED_LOCALES as readonly string[]).includes(value)
  );
}

export function isUiLanguage(value: unknown): value is UiLanguage {
  return value === 'auto' || isSupportedLocale(value);
}

/** Coerces untrusted stored values to a valid `UiLanguage` (default `'auto'`). */
export function normalizeUiLanguage(value: unknown): UiLanguage {
  return isUiLanguage(value) ? value : DEFAULT_UI_LANGUAGE;
}

/**
 * Maps a BCP-47 / Chrome locale tag (`zh-CN`, `zh_Hans_CN`, `pt-PT`, `en-GB`…)
 * to one of the supported locales, falling back to `en`.
 * Every Chinese variant maps to `zh_CN`, and every Portuguese variant to `pt_BR`.
 */
export function mapLanguageTagToLocale(tag: string | null | undefined): SupportedLocale {
  if (!tag) {
    return DEFAULT_LOCALE;
  }
  const normalized = tag.trim().replace(/_/g, '-').toLowerCase();
  const primary = normalized.split('-')[0] ?? '';
  switch (primary) {
    case 'zh':
      return 'zh_CN';
    case 'pt':
      return 'pt_BR';
    case 'ja':
      return 'ja';
    case 'ko':
      return 'ko';
    case 'es':
      return 'es';
    case 'fr':
      return 'fr';
    case 'de':
      return 'de';
    case 'it':
      return 'it';
    case 'ru':
      return 'ru';
    default:
      return DEFAULT_LOCALE;
  }
}

function readBrowserLanguageTags(): string[] {
  const tags: string[] = [];
  try {
    const chromeUi =
      typeof chrome !== 'undefined' ? chrome.i18n?.getUILanguage?.() : undefined;
    if (chromeUi) {
      tags.push(chromeUi);
    }
  } catch {
    // Ignore: chrome.i18n may be unavailable in tests or restricted contexts.
  }
  if (typeof navigator !== 'undefined') {
    if (navigator.language) {
      tags.push(navigator.language);
    }
    if (Array.isArray(navigator.languages)) {
      tags.push(...navigator.languages);
    }
  }
  return tags;
}

/** Locale the browser UI is using (via `chrome.i18n` or `navigator.language`). */
export function detectBrowserLocale(): SupportedLocale {
  const [first] = readBrowserLanguageTags();
  return mapLanguageTagToLocale(first);
}

/** Resolves a stored `UiLanguage` (including `'auto'`) to a concrete locale. */
export function resolveLocale(language: UiLanguage): SupportedLocale {
  return language === 'auto' ? detectBrowserLocale() : language;
}

/** BCP-47 tag for `Intl` / `<html lang>` (e.g. `zh_CN` -> `zh-CN`). */
export function localeToBcp47(locale: SupportedLocale): string {
  return locale.replace('_', '-');
}
