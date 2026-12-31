import { describe, expect, test } from 'bun:test'

import { PAIRS, PAIRS_OVER_LIMIT, SLOWDOWN_LIMIT, judge, type Pair } from './request-speed-verdict.ts'

function pairsOf(headOverBase: (index: number) => number, base: (index: number) => number = () => 1000): Pair[] {
  return Array.from({ length: PAIRS }, (_, index) => ({
    base: { text: base(index) },
    head: { text: base(index) * headOverBase(index) },
  }))
}

describe('request speed verdict', () => {
  test('should pass when both sides take the same time', () => {
    expect(judge(pairsOf(() => 1))).toEqual([
      { name: 'text', baseNs: 1000, headNs: 1000, ratio: 1, pairsOverLimit: 0, slower: false },
    ])
  })

  test('should fail from the calibrated number of pairs over the limit, not one earlier', () => {
    const slowIn = (count: number) => judge(pairsOf((index) => (index < count ? 1.1 : 1)))[0]!

    expect(slowIn(PAIRS_OVER_LIMIT - 1).slower).toBe(false)
    expect(slowIn(PAIRS_OVER_LIMIT).slower).toBe(true)
  })

  test('should pass a slowdown at the limit', () => {
    expect(judge(pairsOf(() => 1 + SLOWDOWN_LIMIT))[0]!.slower).toBe(false)
  })

  test('should not take a runner slowing down midway for a slowdown', () => {
    const [verdict] = judge(pairsOf(() => 1, (index) => (index < 10 ? 1000 : 3000)))

    expect(verdict).toMatchObject({ ratio: 1, slower: false })
  })

  test('should judge each case on its own', () => {
    const pairs = pairsOf(() => 1).map(({ base, head }) => ({
      base: { ...base, controller: 1000 },
      head: { ...head, controller: 1200 },
    }))

    expect(judge(pairs).map(({ name, slower }) => [name, slower])).toEqual([['text', false], ['controller', true]])
  })

  test('should refuse a sample without a usable time rather than pass it', () => {
    const pairs = pairsOf(() => 1)
    pairs[3] = { base: {}, head: { text: 1000 } }

    expect(() => judge(pairs)).toThrow('no usable time')
  })

  test('should refuse a number of pairs it is not calibrated for', () => {
    expect(() => judge(pairsOf(() => 1).slice(1))).toThrow('calibrated for')
  })

  test('should hold the false alarm rate its comment states', () => {
    let probability = 0
    for (let k = PAIRS_OVER_LIMIT; k <= PAIRS; k++) {
      let ways = 1
      for (let i = 0; i < k; i++) ways = (ways * (PAIRS - i)) / (i + 1)
      probability += ways / 2 ** PAIRS
    }

    expect(probability).toBeCloseTo(0.0073, 4)
  })
})
