import fa from '../i18n/fa.json'
import type { Locale } from './save'

export type Dictionary = Record<string, string>
const DICTIONARIES: Record<Locale, Dictionary> = { fa }

/** Persian is the published language of this game. */
export function detectLocale(_languages: readonly string[] | undefined): Locale {
  return 'fa'
}

/** Migrate old English/Chinese locale choices to the Persian interface. */
export function resolveLocale(saved: Locale | '', languages: readonly string[] | undefined): Locale {
  return saved === 'fa' ? 'fa' : detectLocale(languages)
}

export class I18n {
  locale: Locale
  private listeners = new Set<(locale: Locale) => void>()

  constructor(locale: Locale) {
    this.locale = locale
    this.applyDocumentLanguage()
  }

  /** Look up `key`, replacing `{name}` placeholders. Missing keys render the key so gaps are visible. */
  t(key: string, vars: Record<string, string | number> = {}): string {
    const text = DICTIONARIES[this.locale][key] ?? key
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`))
  }

  set(locale: Locale): void {
    if (locale === this.locale) return
    this.locale = locale
    this.applyDocumentLanguage()
    for (const fn of this.listeners) fn(locale)
  }

  private applyDocumentLanguage(): void {
    document.documentElement.lang = this.locale
    document.documentElement.dir = this.locale === 'fa' ? 'rtl' : 'ltr'
  }

  onChange(fn: (locale: Locale) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

export const DICTIONARY_KEYS = { fa: Object.keys(fa) }
