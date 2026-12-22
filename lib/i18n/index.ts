import de from '../../public/_locales/de/messages.json';
import en from '../../public/_locales/en/messages.json';
import es from '../../public/_locales/es/messages.json';
import fr from '../../public/_locales/fr/messages.json';
import it from '../../public/_locales/it/messages.json';
import ja from '../../public/_locales/ja/messages.json';
import ko from '../../public/_locales/ko/messages.json';
import ptBR from '../../public/_locales/pt_BR/messages.json';
import ru from '../../public/_locales/ru/messages.json';
import zhCN from '../../public/_locales/zh_CN/messages.json';

export const SUPPORTED_LOCALES = ['en', 'zh_CN', 'ja', 'ko', 'es', 'fr', 'de', 'it', 'pt_BR', 'ru'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type UiLanguage = 'auto' | SupportedLocale;
export const DEFAULT_LOCALE: SupportedLocale = 'en';
export const DEFAULT_UI_LANGUAGE: UiLanguage = 'auto';
export const UI_LANGUAGE_STORAGE_KEY = 'uiLanguage';
export const UI_LANGUAGE_OPTIONS: readonly UiLanguage[] = ['auto', ...SUPPORTED_LOCALES];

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

export interface CatalogEntry {
  message: string;
  description?: string;
  placeholders?: Record<string, { content: string; example?: string }>;
}
export type Catalog = Record<string, CatalogEntry>;
export type MessageKey = keyof typeof en;
export type Substitutions = string | number | ReadonlyArray<string | number>;

export const CATALOGS: Readonly<Record<SupportedLocale, Catalog>> = {
  en: en as Catalog,
  zh_CN: zhCN as Catalog,
  ja: ja as Catalog,
  ko: ko as Catalog,
  es: es as Catalog,
  fr: fr as Catalog,
  de: de as Catalog,
  it: it as Catalog,
  pt_BR: ptBR as Catalog,
  ru: ru as Catalog,
};

const TAG_MAP: Record<string, SupportedLocale> = {
  zh: 'zh_CN', pt: 'pt_BR', ja: 'ja', ko: 'ko', es: 'es', fr: 'fr', de: 'de', it: 'it', ru: 'ru',
};

export const isSupportedLocale = (v: unknown): v is SupportedLocale =>
  typeof v === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(v);
export const isUiLanguage = (v: unknown): v is UiLanguage => v === 'auto' || isSupportedLocale(v);
export const normalizeUiLanguage = (v: unknown): UiLanguage => (isUiLanguage(v) ? v : DEFAULT_UI_LANGUAGE);
export const localeToBcp47 = (locale: SupportedLocale): string => locale.replace('_', '-');

export function mapLanguageTagToLocale(tag: string | null | undefined): SupportedLocale {
  if (!tag) return DEFAULT_LOCALE;
  const primary = tag.trim().replace(/_/g, '-').toLowerCase().split('-')[0] ?? '';
  return TAG_MAP[primary] ?? DEFAULT_LOCALE;
}

export function detectBrowserLocale(): SupportedLocale {
  let first: string | undefined;
  try {
    first = typeof chrome !== 'undefined' ? chrome.i18n?.getUILanguage?.() : undefined;
  } catch {}
  if (!first && typeof navigator !== 'undefined') {
    first = navigator.language || navigator.languages?.[0];
  }
  return mapLanguageTagToLocale(first);
}

export const resolveLocale = (language: UiLanguage): SupportedLocale =>
  language === 'auto' ? detectBrowserLocale() : language;

export function formatMessage(entry: CatalogEntry, substitutions?: Substitutions): string {
  const subs =
    substitutions === undefined
      ? []
      : typeof substitutions === 'string' || typeof substitutions === 'number'
        ? [String(substitutions)]
        : substitutions.map(String);
  const placeholders = new Map<string, string>();
  for (const [k, v] of Object.entries(entry.placeholders ?? {})) placeholders.set(k.toLowerCase(), v.content);

  const fillNum = (s: string) => s.replace(/\$([1-9])/g, (_m, d: string) => subs[Number(d) - 1] ?? '');
  return entry.message.replace(/\$(?:(\$)|([A-Za-z0-9_@]+)\$|([1-9]))/g, (m, dollar?: string, name?: string, digit?: string) => {
    if (dollar) return '$';
    if (name) {
      const content = placeholders.get(name.toLowerCase());
      return content === undefined ? m : fillNum(content);
    }
    return digit ? (subs[Number(digit) - 1] ?? '') : m;
  });
}

export function translate(locale: SupportedLocale, key: MessageKey | string, substitutions?: Substitutions): string {
  const entry = CATALOGS[locale]?.[key] ?? CATALOGS[DEFAULT_LOCALE][key];
  return entry ? formatMessage(entry, substitutions) : key;
}

function getLocalArea(): chrome.storage.LocalStorageArea | undefined {
  try {
    return typeof chrome !== 'undefined' ? chrome.storage?.local : undefined;
  } catch {
    return undefined;
  }
}

export async function loadUiLanguage(): Promise<UiLanguage> {
  try {
    const stored = await getLocalArea()?.get(UI_LANGUAGE_STORAGE_KEY);
    return normalizeUiLanguage(stored?.[UI_LANGUAGE_STORAGE_KEY]);
  } catch {
    return DEFAULT_UI_LANGUAGE;
  }
}

export async function saveUiLanguage(language: UiLanguage): Promise<void> {
  await getLocalArea()?.set({ [UI_LANGUAGE_STORAGE_KEY]: normalizeUiLanguage(language) });
}

export function subscribeUiLanguage(listener: (language: UiLanguage) => void): () => void {
  const onChanged = typeof chrome !== 'undefined' ? chrome.storage?.onChanged : undefined;
  if (!onChanged) return () => {};
  const handler = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[UI_LANGUAGE_STORAGE_KEY]) {
      listener(normalizeUiLanguage(changes[UI_LANGUAGE_STORAGE_KEY].newValue));
    }
  };
  onChanged.addListener(handler);
  return () => onChanged.removeListener(handler);
}

let activeLanguage: UiLanguage = DEFAULT_UI_LANGUAGE;
export const setActiveUiLanguage = (language: UiLanguage): void => { activeLanguage = language; };
export const getActiveUiLanguage = (): UiLanguage => activeLanguage;
export const getActiveLocale = (): SupportedLocale => resolveLocale(activeLanguage);
export const t = (key: MessageKey, substitutions?: Substitutions): string =>
  translate(getActiveLocale(), key, substitutions);

export async function initUiLanguage(onChange?: (language: UiLanguage) => void): Promise<() => void> {
  const unsubscribe = subscribeUiLanguage((lang) => {
    setActiveUiLanguage(lang);
    onChange?.(lang);
  });
  setActiveUiLanguage(await loadUiLanguage());
  return unsubscribe;
}
