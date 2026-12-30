import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LIGHT_SURFACE_CRITICAL_CSS } from '../../config/document-theme.js'

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')

const css = read('resources/css/app.css')

/** The `--g-*` declarations of the token block that opens with `selector`. */
function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {\n  --g-`)
  expect(start, `${selector} token block`).toBeGreaterThan(-1)
  const block = css.slice(start, css.indexOf('\n}', start))
  return new Map([...block.matchAll(/--g-([\w-]+):\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!]))
}

const light = tokens(':root')
const dark = tokens(':root.dark')

describe('docs theme tokens', () => {
  it('paints the first frame in the colours the stylesheet settles on', () => {
    expect(LIGHT_SURFACE_CRITICAL_CSS).toContain(`body.docs-theme{background:${light.get('page')};color:${light.get('text')};}`)
    expect(LIGHT_SURFACE_CRITICAL_CSS).toContain(`html.dark body.docs-theme{background:${dark.get('page')};color:${dark.get('text')};}`)
  })

  it('gives mermaid hex values, the only form its themes can take', () => {
    const source = read('resources/js/pages/Docs/Show.tsx')
    const names = [...source.matchAll(/token\('([\w-]+)'\)/g)].map((match) => match[1]!)

    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      expect(light.get(name), `light ${name}`).toMatch(/^#[\da-f]{6}$/)
      expect(dark.get(name), `dark ${name}`).toMatch(/^#[\da-f]{6}$/)
    }
  })
})
