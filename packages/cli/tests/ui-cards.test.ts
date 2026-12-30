import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Link } from '@inertiajs/react'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { contrastRatio, pageThemes } from '../../server/tests/support/contrast'
import { Alert, type AlertTone } from '../templates/scaffold/ui/resources/js/components/ui/Alert'
import { LinkCard } from '../templates/scaffold/ui/resources/js/components/ui/LinkCard'

type Element = ReactElement<{ children?: ReactNode; className?: string } & Record<string, unknown>>

/** Every element of a tree, in document order; the components hold no hooks, so calling one gives its tree. */
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement(node)) return []
  const element = node as Element
  return [element, ...elements(element.props.children)]
}

describe('LinkCard', () => {
  const tree = elements(LinkCard({ href: '/posts/1', title: 'Hello', meta: 'Draft', actions: 'Edit', children: 'Body' }))

  it('should hold one link, named by the title alone', () => {
    const links = tree.filter((element) => element.type === Link)
    expect(links).toHaveLength(1)
    expect(links[0]!.props).toMatchObject({ href: '/posts/1', children: 'Hello' })
    expect(tree[0]!.type).toBe('article')
  })

  // An interactive element inside a link is invalid HTML, and its click would open the card.
  it('should keep the actions out of the link and above it', () => {
    const holder = tree.find((element) => element.props.children === 'Edit')!
    expect(holder.props.className).toContain('relative z-10')
    const link = tree.find((element) => element.type === Link)!
    expect(link.props.className).toContain('after:absolute after:inset-0')
  })
})

describe('Alert', () => {
  const TONES: AlertTone[] = ['ok', 'warn', 'danger']

  it('should give each tone its own icon shape, so the tone reads without its color', () => {
    const shapes = TONES.map((tone) => elements(Alert({ tone, children: 'x' })).find((element) => element.type === 'path')!.props.d)
    expect(new Set(shapes).size).toBe(TONES.length)
  })

  it('should render the title and the action only when given', () => {
    const texts = (node: ReactNode) => elements(node).map((element) => element.props.children)
    expect(texts(Alert({ title: 'Saved', action: 'Undo', children: 'x' }))).toEqual(expect.arrayContaining(['Saved', 'Undo']))
    expect(elements(Alert({ children: 'x' })).filter((element) => element.type === 'p')).toEqual([])
  })
})

/** Each text token, and every ground a shipped component or page prints it on. */
const TEXT_PAIRS: Record<string, string[]> = {
  heading: ['page', 'panel', 'raised', 'ok-tint', 'warn-tint', 'danger-tint'],
  text: ['page', 'panel', 'raised', 'field', 'ok-tint', 'warn-tint', 'danger-tint'],
  'text-2': ['page', 'panel', 'raised'],
  muted: ['page', 'panel', 'raised', 'field'],
  'accent-text': ['page', 'panel', 'raised', 'accent-tint'],
  ok: ['page', 'panel', 'ok-tint'],
  warn: ['page', 'panel', 'warn-tint'],
  danger: ['page', 'panel', 'danger-tint'],
  'on-accent': ['accent', 'accent-down'],
}

describe('the shipped guren.css', () => {
  const themes = pageThemes(
    readFileSync(join(import.meta.dir, '../templates/scaffold/guren-ui/resources/css/guren.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, ''),
  )

  it.each(['light', 'dark'] as const)('should print every text token at 4.5:1 or more in the %s theme', (theme) => {
    const tokens = themes[theme]
    const failing = Object.entries(TEXT_PAIRS).flatMap(([text, grounds]) =>
      grounds.filter((ground) => contrastRatio(tokens[text]!, tokens[ground]!) < 4.5).map((ground) => `${text} on ${ground}`),
    )
    expect(failing).toEqual([])
  })

  it.each(['light', 'dark'] as const)('should draw the focus ring at 3:1 or more in the %s theme', (theme) => {
    const tokens = themes[theme]
    for (const ground of ['page', 'panel', 'field']) expect(contrastRatio(tokens.focus!, tokens[ground]!)).toBeGreaterThanOrEqual(3)
  })
})
