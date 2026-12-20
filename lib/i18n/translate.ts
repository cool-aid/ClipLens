import { CATALOGS, type CatalogEntry, type MessageKey } from './catalogs';
import { DEFAULT_LOCALE, type SupportedLocale } from './locales';

export type Substitutions = string | number | ReadonlyArray<string | number>;

function toSubstitutionList(substitutions: Substitutions | undefined): string[] {
  if (substitutions === undefined) {
    return [];
  }
  if (typeof substitutions === 'string' || typeof substitutions === 'number') {
    return [String(substitutions)];
  }
  return substitutions.map(String);
}

const TOKEN_PATTERN = /\$(?:(\$)|([A-Za-z0-9_@]+)\$|([1-9]))/g;
const NUMBERED_PATTERN = /\$([1-9])/g;

/**
 * Expands a Chrome `messages.json` entry:
 * `$1`..`$9` positional substitutions, named `$PLACEHOLDER$` tokens (resolved via
 * the entry's `placeholders` map, case-insensitive) and `$$` -> `$`.
 */
export function formatMessage(
  entry: CatalogEntry,
  substitutions?: Substitutions,
): string {
  const subs = toSubstitutionList(substitutions);
  const placeholders = new Map<string, string>();
  for (const [name, def] of Object.entries(entry.placeholders ?? {})) {
    placeholders.set(name.toLowerCase(), def.content);
  }

  const fillNumbered = (text: string): string =>
    text.replace(NUMBERED_PATTERN, (_m, digit: string) => subs[Number(digit) - 1] ?? '');

  return entry.message.replace(
    TOKEN_PATTERN,
    (match, dollar?: string, name?: string, digit?: string) => {
      if (dollar) {
        return '$';
      }
      if (name) {
        const content = placeholders.get(name.toLowerCase());
        return content === undefined ? match : fillNumbered(content);
      }
      if (digit) {
        return subs[Number(digit) - 1] ?? '';
      }
      return match;
    },
  );
}

/**
 * Looks up `key` for `locale`, falling back to English and finally to the key
 * itself.
 */
export function translate(
  locale: SupportedLocale,
  key: MessageKey | string,
  substitutions?: Substitutions,
): string {
  const entry = CATALOGS[locale]?.[key] ?? CATALOGS[DEFAULT_LOCALE][key];
  if (!entry) {
    return key;
  }
  return formatMessage(entry, substitutions);
}
