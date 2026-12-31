import { describe, expect, it } from 'vitest'
import en from '../src/i18n/en.json'
import fa from '../src/i18n/fa.json'
import zh from '../src/i18n/zh-CN.json'
import { detectLocale, resolveLocale } from '../src/engine/i18n'

describe('i18n', () => {
  it('uses Persian for all browser language settings', () => {
    expect(detectLocale(['fa-IR', 'en'])).toBe('fa')
    expect(detectLocale(['zh-CN'])).toBe('fa')
    expect(detectLocale(['en-US'])).toBe('fa')
    expect(detectLocale([])).toBe('fa')
    expect(detectLocale(undefined)).toBe('fa')
  })

  it('keeps Persian for new and legacy saved choices', () => {
    expect(resolveLocale('fa', ['en-US'])).toBe('fa')
    expect(resolveLocale('', ['zh-CN'])).toBe('fa')
  })

  it('keeps dictionaries aligned and placeholders intact', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fa).sort())
    expect(Object.keys(zh).sort()).toEqual(Object.keys(fa).sort())
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const [key, value] of Object.entries(fa)) {
      expect(vars((en as Record<string, string>)[key]), key).toEqual(vars(value))
      expect(vars((zh as Record<string, string>)[key]), key).toEqual(vars(value))
    }
  })
})
