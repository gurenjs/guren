// How much slower a case may get before the check fails.
export const SLOWDOWN_LIMIT = 0.05
export const PAIRS = 25
// Of the 25 pairs, how many must exceed the limit. If a case is slower by the limit or less, each
// pair exceeds it at most half the time, and 19 or more do so with probability 0.73% (sign test).
export const PAIRS_OVER_LIMIT = 19

export type Sample = Record<string, number>
export interface Pair { base: Sample; head: Sample }
export interface CaseVerdict {
  name: string
  baseNs: number
  headNs: number
  /** Median over the pairs of head / base. */
  ratio: number
  pairsOverLimit: number
  slower: boolean
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/** Each pair is compared with itself only, so a runner that slows down midway moves both sides. */
export function judge(pairs: readonly Pair[]): CaseVerdict[] {
  if (pairs.length !== PAIRS) throw new Error(`the verdict is calibrated for ${PAIRS} pairs, got ${pairs.length}`)
  return Object.keys(pairs[0]!.head).map((name) => {
    const ratios = pairs.map(({ base, head }) => head[name]! / base[name]!)
    if (!ratios.every((ratio) => Number.isFinite(ratio) && ratio > 0)) throw new Error(`case ${name}: a sample has no usable time`)
    const pairsOverLimit = ratios.filter((ratio) => ratio > 1 + SLOWDOWN_LIMIT).length
    return {
      name,
      baseNs: median(pairs.map(({ base }) => base[name]!)),
      headNs: median(pairs.map(({ head }) => head[name]!)),
      ratio: median(ratios),
      pairsOverLimit,
      slower: pairsOverLimit >= PAIRS_OVER_LIMIT,
    }
  })
}
