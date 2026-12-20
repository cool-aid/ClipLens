import {
  DEFAULT_UI_LANGUAGE,
  normalizeUiLanguage,
  type UiLanguage,
} from './locales';

export const UI_LANGUAGE_STORAGE_KEY = 'uiLanguage';

function getLocalArea(): chrome.storage.LocalStorageArea | undefined {
  try {
    return typeof chrome !== 'undefined' ? chrome.storage?.local : undefined;
  } catch {
    return undefined;
  }
}

/** Reads the persisted UI language from `chrome.storage.local` (default `'auto'`). */
export async function loadUiLanguage(): Promise<UiLanguage> {
  const area = getLocalArea();
  if (!area) {
    return DEFAULT_UI_LANGUAGE;
  }
  try {
    const stored = await area.get(UI_LANGUAGE_STORAGE_KEY);
    return normalizeUiLanguage(stored?.[UI_LANGUAGE_STORAGE_KEY]);
  } catch {
    return DEFAULT_UI_LANGUAGE;
  }
}

/** Persists the UI language to `chrome.storage.local`. */
export async function saveUiLanguage(language: UiLanguage): Promise<void> {
  const area = getLocalArea();
  if (!area) {
    return;
  }
  await area.set({ [UI_LANGUAGE_STORAGE_KEY]: normalizeUiLanguage(language) });
}

/**
 * Invokes `listener` whenever `uiLanguage` changes in `chrome.storage.local`
 * (including removal, which reports `'auto'`). Returns an unsubscribe function.
 */
export function subscribeUiLanguage(
  listener: (language: UiLanguage) => void,
): () => void {
  const onChanged = typeof chrome !== 'undefined' ? chrome.storage?.onChanged : undefined;
  if (!onChanged) {
    return () => {};
  }

  const handler = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string,
  ): void => {
    if (areaName !== 'local') {
      return;
    }
    const change = changes[UI_LANGUAGE_STORAGE_KEY];
    if (!change) {
      return;
    }
    listener(normalizeUiLanguage(change.newValue));
  };

  onChanged.addListener(handler);
  return () => {
    onChanged.removeListener(handler);
  };
}
