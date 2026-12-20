import type { MessageKey } from './catalogs';
import {
  DEFAULT_UI_LANGUAGE,
  resolveLocale,
  type SupportedLocale,
  type UiLanguage,
} from './locales';
import { loadUiLanguage, subscribeUiLanguage } from './storage';
import { type Substitutions, translate } from './translate';

export * from './locales';
export * from './storage';
export { CATALOGS, type CatalogEntry, type MessageKey } from './catalogs';
export { formatMessage, translate, type Substitutions } from './translate';

let activeLanguage: UiLanguage = DEFAULT_UI_LANGUAGE;

/** Sets the process-wide UI language used by `t()`. */
export function setActiveUiLanguage(language: UiLanguage): void {
  activeLanguage = language;
}

export function getActiveUiLanguage(): UiLanguage {
  return activeLanguage;
}

/** Concrete locale (`'auto'` already resolved) for the active UI language. */
export function getActiveLocale(): SupportedLocale {
  return resolveLocale(activeLanguage);
}

/** Translates `key` in the active UI language (active -> `en` -> key). */
export function t(key: MessageKey, substitutions?: Substitutions): string {
  return translate(getActiveLocale(), key, substitutions);
}

/**
 * Loads the persisted language into the active state, then keeps it in sync
 * with `chrome.storage.onChanged`. `onChange` fires after the active language
 * was updated (not for the initial load). Returns an unsubscribe function.
 */
export async function initUiLanguage(
  onChange?: (language: UiLanguage) => void,
): Promise<() => void> {
  const unsubscribe = subscribeUiLanguage((language) => {
    setActiveUiLanguage(language);
    onChange?.(language);
  });
  setActiveUiLanguage(await loadUiLanguage());
  return unsubscribe;
}
