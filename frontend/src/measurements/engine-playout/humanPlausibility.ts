import path from 'node:path'
import { Chess } from 'chess.js'
import { summarize } from '@/measurements/shared/statistics'
import { createOnnxMaia3Policy, maia3ModelPath } from '@/measurements/shared/onnxHumanPolicy'
import { proposeHumanCandidates, type HumanMovePolicy } from '@/utils/humanMovePolicy'
import { readRunDetail } from './playoutRunStore'
import { FLATTENED_REPORT_GROUPS, type PuzzleMeasurement } from './report'

/**
 * How human the defender's moves were, scored post hoc from a run's recorded plies by the
 * same Maia-3 model (Elo 2600) the `maia-*` defenders select with. Delay and trickiness are
 * exactly what the delayer and the Trickster optimize, so without a measure like this the
 * playout could only ever penalize a defender for being human.
 *
 * Per defender move, over the scored (trimmed) line:
 * - `logProbability` — Maia's log-probability of the move played; the headline number.
 * - `topChoice` — whether it was Maia's single most likely move.
 * - `proposed` — whether it was among the candidates Maia proposes
 *   (`proposeHumanCandidates`). For a `maia-*` arm, the moves outside that set are the
 *   gate's fallbacks to the engine's lines, plus stalled-draw zeroing moves.
 *
 * This is circular for the `maia-*` arms — `maia-pure` plays Maia's top outcome-holding move
 * by construction — so it does not rank them against each other. What it shows is how far
 * the engine-led selector is from human play, and how much human-likeness each of the
 * delayer and the Trickster costs when layered on top of Maia.
 */

// Floor for a move Maia rates as all but impossible, so one freak move cannot drag a
// puzzle's mean log-probability to minus infinity
const MIN_PROBABILITY = 1e-6

interface MoveScore {
  logProbability: number
  topChoice: boolean
  proposed: boolean
}

interface PuzzlePlausibility {
  measurement: PuzzleMeasurement
  moves: MoveScore[]
}

function sanToUci(fen: string, san: string): string {
  const move = new Chess(fen).move(san)
  return move.from + move.to + (move.promotion ?? '')
}

async function scoreMove(
  policy: HumanMovePolicy,
  cache: Map<string, Map<string, number>>,
  fen: string,
  san: string,
): Promise<MoveScore> {
  let probabilities = cache.get(fen)
  if (!probabilities) {
    probabilities = await policy.getMoveProbabilities(fen)
    cache.set(fen, probabilities)
  }
  const uci = sanToUci(fen, san)
  const proposed = proposeHumanCandidates(probabilities)
  return {
    logProbability: Math.log(Math.max(MIN_PROBABILITY, probabilities.get(uci) ?? 0)),
    topChoice: proposed[0] === uci,
    proposed: proposed.includes(uci),
  }
}

async function scoreRun(
  policy: HumanMovePolicy,
  measurements: PuzzleMeasurement[],
): Promise<PuzzlePlausibility[]> {
  const cache = new Map<string, Map<string, number>>()
  const scored: PuzzlePlausibility[] = []
  for (const measurement of measurements) {
    const moves: MoveScore[] = []
    for (const playout of measurement.playouts) {
      for (const ply of playout.plies) {
        if (ply.side === 'defender')
          moves.push(await scoreMove(policy, cache, ply.fenBefore, ply.san))
      }
    }
    scored.push({ measurement, moves })
  }
  return scored
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

// Averaged per puzzle first, like every other playout score: a long playout must not
// outweigh the puzzles whose defense was short
function puzzleMeans(puzzles: PuzzlePlausibility[], pick: (move: MoveScore) => number): number[] {
  return puzzles.filter(({ moves }) => moves.length > 0).map(({ moves }) => mean(moves.map(pick)))
}

function formatMeanWithError(values: number[], scale = 1, digits = 3): string {
  const { mean: average, stdDev } = summarize(values)
  const sem = values.length === 0 ? 0 : stdDev / Math.sqrt(values.length)
  return `${(average * scale).toFixed(digits)}±${(sem * scale).toFixed(digits)}`
}

function formatRun(name: string, puzzles: PuzzlePlausibility[]): string {
  const rows = FLATTENED_REPORT_GROUPS.map((group) => {
    const inGroup = puzzles.filter(({ measurement }) => group.includes(measurement.puzzle))
    const moveCount = inGroup.reduce((sum, { moves }) => sum + moves.length, 0)
    return (
      `  ${group.label.padEnd(26)} n=${String(inGroup.length).padStart(3)} ` +
      `moves=${String(moveCount).padStart(5)}  ` +
      `logp=${formatMeanWithError(puzzleMeans(inGroup, (m) => m.logProbability)).padStart(13)}  ` +
      `top1=${formatMeanWithError(
        puzzleMeans(inGroup, (m) => Number(m.topChoice)),
        100,
        1,
      ).padStart(11)}%  ` +
      `proposed=${formatMeanWithError(
        puzzleMeans(inGroup, (m) => Number(m.proposed)),
        100,
        1,
      ).padStart(11)}%`
    )
  })
  return [`${name}`, ...rows].join('\n')
}

export async function reportHumanPlausibility(options: {
  frontendRoot: string
  detailFiles: string[]
}): Promise<void> {
  const policy = await createOnnxMaia3Policy(maia3ModelPath(options.frontendRoot))
  console.log(
    'Human plausibility of the defender moves (Maia-3 23M, Elo 2600), per-puzzle means ± sem\n' +
      '  logp: mean log-probability of the move played (0 = certain; higher is more human)\n' +
      "  top1: share that were Maia's most likely move; proposed: share inside Maia's candidates\n",
  )
  for (const detailFile of options.detailFiles) {
    const detail = readRunDetail(path.join(options.frontendRoot, detailFile))
    if (detail === null) {
      console.log(`${detailFile}: empty, skipped\n`)
      continue
    }
    const puzzles = await scoreRun(policy, detail.measurements)
    console.log(`${formatRun(`${detailFile} (defender: ${detail.header.defender})`, puzzles)}\n`)
  }
}
