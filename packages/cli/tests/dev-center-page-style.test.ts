import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const pageDir = join(import.meta.dir, '../src/dev-center-page')
const css = /<style>([\s\S]*?)<\/style>/.exec(readFileSync(join(pageDir, 'index.html'), 'utf8'))![1]!
const block = (selector: string) => {
  const start = css.indexOf(`${selector}{`)
  return css.slice(start, css.indexOf('}', start))
}
const tokens = (source: string) => new Set([...source.matchAll(/(--g-[\w-]+):/g)].map((match) => match[1]!))

describe('the Dev Center page styles', () => {
  test('every design token a rule reads is defined', () => {
    const defined = tokens(block(':root'))
    const read = new Set([...css.matchAll(/var\((--g-[\w-]+)/g)].map((match) => match[1]!))
    expect([...read].filter((name) => !defined.has(name))).toEqual([])
  })

  test('the dark theme is the same whether the reader or the system picks it', () => {
    const chosen = block(':root.dark').slice(':root.dark'.length)
    const system = block('@media(prefers-color-scheme:dark){:root').slice('@media(prefers-color-scheme:dark){:root'.length)
    expect(system).toBe(chosen)
  })

  test('every button names a variant that has a rule', () => {
    const sources = readdirSync(pageDir).filter((name) => /\.(ts|html)$/.test(name)).map((name) => readFileSync(join(pageDir, name), 'utf8'))
    const buttons = sources.flatMap((source) => [...source.matchAll(/(["'])(g-btn(?: [^"']*)?)\1/g)].map((match) => match[2]!))
    expect(buttons.length).toBeGreaterThan(0)
    for (const classes of buttons) {
      const variant = /g-btn-(?:primary|secondary|ghost|danger)\b/.exec(classes)?.[0]
      expect(variant, `"${classes}" names no variant`).toBeDefined()
      expect(css).toContain(`.${variant}{`)
    }
  })
})
