import { Chess } from 'chess.js'
import type { SelectorAblation } from '@/composables/useMoveSelector'
import { summarize } from '@/measurements/shared/statistics'
import { acceptedMoveProbability, type BenchmarkPosition } from './humanBenchmark'

// One selection's sampling distribution per run, for every benchmark position in file order
export interface SelectorRuns {
  selector: SelectorAblation
  runsByPosition: ReadonlyMap<string, number>[][]
}

interface PositionScore {
  meanAccuracy: number
  runToRunStdDev: number
}

interface SelectorScore {
  selector: SelectorAblation
  positions: PositionScore[]
  meanAccuracy: number
  standardError: number
  meanRunToRunStdDev: number
  worstRunToRunStdDev: number
}

// Below this a position's misses are listed, so the report says what was played instead
const MISS_LISTING_THRESHOLD = 0.95

function scoreSelector(positions: BenchmarkPosition[], runs: SelectorRuns): SelectorScore {
  const positionScores = positions.map((position, index): PositionScore => {
    const accuracies = runs.runsByPosition[index]!.map((probabilities) =>
      acceptedMoveProbability(position, probabilities),
    )
    const { mean, stdDev } = summarize(accuracies)
    return { meanAccuracy: mean, runToRunStdDev: stdDev }
  })
  const accuracy = summarize(positionScores.map((score) => score.meanAccuracy))
  const spread = summarize(positionScores.map((score) => score.runToRunStdDev))
  return {
    selector: runs.selector,
    positions: positionScores,
    meanAccuracy: accuracy.mean,
    standardError: accuracy.count === 0 ? 0 : accuracy.stdDev / Math.sqrt(accuracy.count),
    meanRunToRunStdDev: spread.mean,
    worstRunToRunStdDev: spread.max,
  }
}

function percent(fraction: number): string {
  return (fraction * 100).toFixed(0)
}

function uciToSan(fen: string, uci: string): string {
  try {
    return new Chess(fen).move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    }).san
  } catch {
    return uci
  }
}

// The unaccepted move the selection leaned to most, by its mean probability over the runs
function likeliestMiss(
  position: BenchmarkPosition,
  runs: ReadonlyMap<string, number>[],
): { san: string; probability: number } | null {
  const summed = new Map<string, number>()
  for (const probabilities of runs) {
    for (const [uci, probability] of probabilities) {
      if (!position.accepts(uci)) summed.set(uci, (summed.get(uci) ?? 0) + probability)
    }
  }
  const [miss] = [...summed].sort((a, b) => b[1] - a[1])
  if (!miss) return null
  return { san: uciToSan(position.fen, miss[0]), probability: miss[1] / runs.length }
}

function formatRanking(scores: SelectorScore[], nameWidth: number): string[] {
  return [
    'Ranking — accuracy: mean over positions ± standard error across positions;',
    "run-to-run sd: how far a position's accuracy moves between runs (mean / worst position)",
    ...scores.map(
      (score, rank) =>
        `  ${String(rank + 1).padStart(2)}. ${score.selector.padEnd(nameWidth)} ` +
        `${(score.meanAccuracy * 100).toFixed(1).padStart(5)}% ± ${(score.standardError * 100).toFixed(1).padStart(4)}   ` +
        `run-to-run sd ${(score.meanRunToRunStdDev * 100).toFixed(1).padStart(4)} / ` +
        `${(score.worstRunToRunStdDev * 100).toFixed(1).padStart(4)}`,
    ),
  ]
}

function formatPositionTable(positions: BenchmarkPosition[], scores: SelectorScore[]): string[] {
  const expectationWidth = Math.max(8, ...positions.map((p) => p.expectation.length))
  const columnWidths = scores.map((score) => Math.max(7, score.selector.length))
  const header =
    `   #  ${'expected'.padEnd(expectationWidth)}  ` +
    scores.map((score, i) => score.selector.padStart(columnWidths[i]!)).join('  ')
  const rows = positions.map(
    (position, index) =>
      `  ${String(index + 1).padStart(2)}  ${position.expectation.padEnd(expectationWidth)}  ` +
      scores
        .map((score, i) => {
          const { meanAccuracy, runToRunStdDev } = score.positions[index]!
          const cell = `${percent(meanAccuracy)}±${percent(runToRunStdDev)}`
          return cell.padStart(columnWidths[i]!)
        })
        .join('  '),
  )
  return [
    'Per position — accuracy % (mean ± run-to-run sd), columns in ranking order',
    header,
    ...rows,
  ]
}

function formatMisses(
  positions: BenchmarkPosition[],
  scores: SelectorScore[],
  runs: SelectorRuns[],
): string[] {
  const runsBySelector = new Map(runs.map((selectorRuns) => [selectorRuns.selector, selectorRuns]))
  const lines = positions.flatMap((position, index) => {
    const misses = scores.flatMap((score) => {
      if (score.positions[index]!.meanAccuracy >= MISS_LISTING_THRESHOLD) return []
      const miss = likeliestMiss(
        position,
        runsBySelector.get(score.selector)!.runsByPosition[index]!,
      )
      return [`${score.selector} ${miss ? `${miss.san} ${percent(miss.probability)}%` : 'no move'}`]
    })
    return misses.length === 0 ? [] : [`  ${String(index + 1).padStart(2)}  ${misses.join(' · ')}`]
  })
  return [
    `Likeliest wrong move where accuracy < ${percent(MISS_LISTING_THRESHOLD)}% (mean probability over the runs)`,
    ...(lines.length > 0 ? lines : ['  none']),
  ]
}

function formatPositions(positions: BenchmarkPosition[]): string[] {
  return [
    'Positions',
    ...positions.map(
      (position, index) =>
        `  ${String(index + 1).padStart(2)}  ${position.fen}  (line ${position.lineNumber})`,
    ),
  ]
}

export function formatHumanBenchmarkReport(
  positions: BenchmarkPosition[],
  runs: SelectorRuns[],
): string {
  const scores = runs
    .map((selectorRuns) => scoreSelector(positions, selectorRuns))
    .sort((a, b) => b.meanAccuracy - a.meanAccuracy)
  const nameWidth = Math.max(...scores.map((score) => score.selector.length))
  return [
    formatRanking(scores, nameWidth),
    formatPositionTable(positions, scores),
    formatMisses(positions, scores, runs),
    formatPositions(positions),
  ]
    .map((section) => section.join('\n'))
    .join('\n\n')
}
