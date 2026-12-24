import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CATALOGS,
  type CatalogEntry,
  detectBrowserLocale,
  formatMessage,
  getActiveLocale,
  getActiveUiLanguage,
  initUiLanguage,
  loadUiLanguage,
  localeToBcp47,
  mapLanguageTagToLocale,
  normalizeUiLanguage,
  resolveLocale,
  saveUiLanguage,
  setActiveUiLanguage,
  SUPPORTED_LOCALES,
  subscribeUiLanguage,
  t,
  translate,
  UI_LANGUAGE_STORAGE_KEY,
} from '../lib/i18n';
import { OverlayController } from '../lib/overlay/controller';
import { MARQUEE_ROOT_ID, MarqueeController } from '../lib/overlay/marquee';
import { OVERLAY_ROOT_ID } from '../lib/overlay/styles';

const LOCALES_DIR = resolve(__dirname, '../public/_locales');

function loadLocaleJson(locale: string): Record<string, CatalogEntry> {
  const filePath = resolve(LOCALES_DIR, locale, 'messages.json');
  return JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, CatalogEntry>;
}

function extractPlaceholderTokens(message: string): string[] {
  const tokens = new Set<string>();
  const pattern = /\$(?!\$)([A-Za-z0-9_@]+)\$/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(message)) !== null) {
    if (match[1]) {
      tokens.add(match[1].toLowerCase());
    }
  }
  return Array.from(tokens).sort();
}

describe('public/_locales/*/messages.json catalogs', () => {
  const enCatalog = loadLocaleJson('en');
  const enKeys = Object.keys(enCatalog).sort();

  it('has all 10 target locales with exact key parity, non-empty strings, and matching placeholders', () => {
    expect(SUPPORTED_LOCALES).toHaveLength(10);

    for (const locale of SUPPORTED_LOCALES) {
      const catalog = loadLocaleJson(locale);
      const keys = Object.keys(catalog).sort();

      expect(keys, `key parity mismatch for ${locale}`).toEqual(enKeys);

      for (const key of enKeys) {
        const entry = catalog[key]!;
        const enEntry = enCatalog[key]!;

        expect(typeof entry.message, `${locale}.${key}.message type`).toBe('string');
        expect(entry.message.trim().length, `${locale}.${key} must not be empty`).toBeGreaterThan(0);

        const enPlaceholders = Object.keys(enEntry.placeholders ?? {})
          .map((p) => p.toLowerCase())
          .sort();
        const localePlaceholders = Object.keys(entry.placeholders ?? {})
          .map((p) => p.toLowerCase())
          .sort();

        expect(localePlaceholders, `${locale}.${key} placeholder keys`).toEqual(enPlaceholders);

        // Placeholder contents (e.g. "$1", "$2") must match en.
        for (const pName of Object.keys(enEntry.placeholders ?? {})) {
          const enContent = enEntry.placeholders![pName]!.content;
          const locContent = entry.placeholders![pName]!.content;
          expect(locContent, `${locale}.${key}.placeholders.${pName}.content`).toBe(enContent);
        }

        // Every named token defined in placeholders must appear in the message, and vice versa.
        const tokens = extractPlaceholderTokens(entry.message);
        expect(tokens, `${locale}.${key} message tokens`).toEqual(localePlaceholders);
      }

      // Preserve brand name across locales.
      expect(catalog.commandCaptureRegion!.message, `${locale} command brand`).toContain('ClipLens');
      expect(catalog.contextMenuSelectText!.message, `${locale} menu brand`).toContain('ClipLens');
      expect(catalog.overlayCloseAria!.message, `${locale} overlay close brand`).toContain('ClipLens');

      // Ensure bundled CATALOGS matches disk JSON.
      expect(Object.keys(CATALOGS[locale]).sort()).toEqual(enKeys);
    }
  });
});

describe('locale resolution', () => {
  const originalChrome = globalThis.chrome;
  const originalLanguage = navigator.language;

  afterEach(() => {
    globalThis.chrome = originalChrome;
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: originalLanguage,
    });
    setActiveUiLanguage('auto');
  });

  it.each([
    ['en', 'en'],
    ['en-US', 'en'],
    ['en_GB', 'en'],
    ['zh', 'zh_CN'],
    ['zh-CN', 'zh_CN'],
    ['zh_CN', 'zh_CN'],
    ['zh-Hans', 'zh_CN'],
    ['zh-Hans-SG', 'zh_CN'],
    ['zh-TW', 'zh_CN'],
    ['ja', 'ja'],
    ['ja-JP', 'ja'],
    ['ko', 'ko'],
    ['ko-KR', 'ko'],
    ['es', 'es'],
    ['es-ES', 'es'],
    ['es-MX', 'es'],
    ['fr', 'fr'],
    ['fr-FR', 'fr'],
    ['fr-CA', 'fr'],
    ['de', 'de'],
    ['de-DE', 'de'],
    ['de-AT', 'de'],
    ['it', 'it'],
    ['it-IT', 'it'],
    ['pt', 'pt_BR'],
    ['pt-BR', 'pt_BR'],
    ['pt-PT', 'pt_BR'],
    ['ru', 'ru'],
    ['ru-RU', 'ru'],
    ['sv-SE', 'en'],
    ['ar', 'en'],
    ['', 'en'],
    [null, 'en'],
    [undefined, 'en'],
  ] as const)('maps %s -> %s', (tag, expected) => {
    expect(mapLanguageTagToLocale(tag)).toBe(expected);
  });

  it('prefers chrome.i18n.getUILanguage over navigator.language', () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'fr-FR',
    });
    globalThis.chrome = {
      i18n: {
        getUILanguage: () => 'ja-JP',
      },
    } as unknown as typeof chrome;

    expect(detectBrowserLocale()).toBe('ja');
    expect(resolveLocale('auto')).toBe('ja');
    expect(resolveLocale('de')).toBe('de');
  });

  it('falls back to navigator.language when chrome.i18n is absent', () => {
    globalThis.chrome = undefined as unknown as typeof chrome;
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'pt-PT',
    });

    expect(detectBrowserLocale()).toBe('pt_BR');
    expect(localeToBcp47('pt_BR')).toBe('pt-BR');
    expect(localeToBcp47('zh_CN')).toBe('zh-CN');
  });

  it('normalizes unknown UI language values to auto', () => {
    expect(normalizeUiLanguage('de')).toBe('de');
    expect(normalizeUiLanguage('auto')).toBe('auto');
    expect(normalizeUiLanguage('xx_YY')).toBe('auto');
    expect(normalizeUiLanguage(null)).toBe('auto');
  });
});

describe('message formatting and fallback', () => {
  it('supports positional $1/$2, named placeholders, and $$ escapes', () => {
    expect(
      formatMessage({ message: 'Hello $1, count=$2, cost=$$5' }, ['Ada', 3]),
    ).toBe('Hello Ada, count=3, cost=$5');

    expect(
      formatMessage(
        {
          message: 'Downloading… $PERCENT$% ($SIZE$)',
          placeholders: {
            percent: { content: '$1' },
            size: { content: '$2' },
          },
        },
        [42, '5.6 MB'],
      ),
    ).toBe('Downloading… 42% (5.6 MB)');
  });

  it('translates active locale with fallback to English and key', () => {
    expect(translate('zh_CN', 'captureRegion')).toBe('截取区域');
    expect(translate('de', 'downloadingKoreanProgress', [60, '8.0 MB'])).toBe(
      'Koreanische OCR wird geladen… 60 % (8.0 MB)',
    );
    expect(translate('ja', 'nonExistentKey')).toBe('nonExistentKey');

    setActiveUiLanguage('es');
    expect(getActiveUiLanguage()).toBe('es');
    expect(getActiveLocale()).toBe('es');
    expect(t('captureRegion')).toBe('Capturar región');
  });
});

describe('uiLanguage storage persistence and live subscription', () => {
  const originalChrome = globalThis.chrome;
  let store: Record<string, unknown>;
  let listeners: Array<
    (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
  >;

  beforeEach(() => {
    store = {};
    listeners = [];
    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(store, items);
            const changes: Record<string, chrome.storage.StorageChange> = {};
            for (const [k, v] of Object.entries(items)) {
              changes[k] = { newValue: v };
            }
            for (const listener of listeners) {
              listener(changes, 'local');
            }
          }),
        },
        onChanged: {
          addListener: vi.fn((fn) => {
            listeners.push(fn);
          }),
          removeListener: vi.fn((fn) => {
            listeners = listeners.filter((l) => l !== fn);
          }),
        },
      },
    } as unknown as typeof chrome;
    setActiveUiLanguage('auto');
  });

  afterEach(() => {
    globalThis.chrome = originalChrome;
    setActiveUiLanguage('auto');
  });

  it('defaults to auto and normalizes invalid stored values', async () => {
    expect(await loadUiLanguage()).toBe('auto');

    store[UI_LANGUAGE_STORAGE_KEY] = 'invalid_locale';
    expect(await loadUiLanguage()).toBe('auto');

    store[UI_LANGUAGE_STORAGE_KEY] = 'ko';
    expect(await loadUiLanguage()).toBe('ko');
  });

  it('saves, subscribes, ignores unrelated changes, and unsubscribes cleanly', async () => {
    const received: string[] = [];
    const unsubscribe = subscribeUiLanguage((lang) => {
      received.push(lang);
    });

    await saveUiLanguage('de');
    expect(store[UI_LANGUAGE_STORAGE_KEY]).toBe('de');
    expect(received).toEqual(['de']);

    // Ignore sync area and unrelated keys.
    for (const fn of listeners) {
      fn({ [UI_LANGUAGE_STORAGE_KEY]: { newValue: 'fr' } }, 'sync');
      fn({ otherKey: { newValue: 'ru' } }, 'local');
    }
    expect(received).toEqual(['de']);

    unsubscribe();
    await saveUiLanguage('ja');
    expect(received).toEqual(['de']);
  });

  it('initUiLanguage loads stored value and syncs live updates', async () => {
    store[UI_LANGUAGE_STORAGE_KEY] = 'fr';
    const onChange = vi.fn();
    const unsubscribe = await initUiLanguage(onChange);

    expect(getActiveUiLanguage()).toBe('fr');
    expect(onChange).not.toHaveBeenCalled();

    await saveUiLanguage('zh_CN');
    expect(getActiveUiLanguage()).toBe('zh_CN');
    expect(onChange).toHaveBeenCalledWith('zh_CN');

    unsubscribe();
  });
});

describe('live overlay and marquee translation refresh', () => {
  afterEach(() => {
    setActiveUiLanguage('en');
    document.body.replaceChildren();
  });

  it('updates overlay button labels, titles, and keyed status live', () => {
    setActiveUiLanguage('en');
    const img = document.createElement('img');
    Object.defineProperty(img, 'naturalWidth', { value: 300, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 200, configurable: true });
    img.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 300,
        bottom: 200,
        width: 300,
        height: 200,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.appendChild(img);

    const overlay = new OverlayController();
    overlay.startLoading(img, 1);

    const root = document.getElementById(OVERLAY_ROOT_ID)!;
    const selectAllBtn = root.querySelector('.cliplens-select-all') as HTMLButtonElement;
    const closeBtn = root.querySelector('.cliplens-close') as HTMLButtonElement;

    expect(selectAllBtn.textContent).toBe('Select All');
    expect(root.querySelector('.cliplens-status')?.textContent).toBe('Analyzing image…');

    setActiveUiLanguage('zh_CN');
    overlay.refreshTranslations();

    expect(selectAllBtn.textContent).toBe('全选');
    expect(selectAllBtn.getAttribute('aria-label')).toBe('全选');
    expect(closeBtn.getAttribute('aria-label')).toBe('关闭 ClipLens 叠加层');
    expect(root.querySelector('.cliplens-status')?.textContent).toBe('正在分析图片…');

    overlay.showNoticeKey(1, 'errDrmProtected', 'error');
    setActiveUiLanguage('de');
    overlay.refreshTranslations();
    expect(root.querySelector('.cliplens-status')?.textContent).toBe(
      'DRM-geschützte Videoframes können nicht gescannt werden',
    );

    // Raw error messages remain untouched across language switches.
    overlay.showNotice(1, 'HTTP 502 Bad Gateway', 'error');
    setActiveUiLanguage('ja');
    overlay.refreshTranslations();
    expect(root.querySelector('.cliplens-status')?.textContent).toBe('HTTP 502 Bad Gateway');

    overlay.dismiss();
  });

  it('updates marquee hint live', () => {
    setActiveUiLanguage('en');
    const marquee = new MarqueeController();
    marquee.start({ onComplete: vi.fn() });

    const hint = document.querySelector(`#${MARQUEE_ROOT_ID} .cliplens-marquee-hint`)!;
    expect(hint.textContent).toBe('Drag to select a region · Esc to cancel');

    setActiveUiLanguage('de');
    marquee.refreshTranslations();
    expect(hint.textContent).toBe(
      'Ziehen, um einen Bereich auszuwählen · Esc zum Abbrechen',
    );

    marquee.cancel();
  });
});
