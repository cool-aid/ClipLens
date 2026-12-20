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
import type { SupportedLocale } from './locales';

export interface CatalogEntry {
  message: string;
  description?: string;
  placeholders?: Record<string, { content: string; example?: string }>;
}

export type Catalog = Record<string, CatalogEntry>;

/** Every message key defined by the English source catalog. */
export type MessageKey = keyof typeof en;

/**
 * Chrome `_locales` catalogs bundled directly into the extension so that popup,
 * content script, service worker and Vitest all resolve strings synchronously
 * from a single source of truth.
 */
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
