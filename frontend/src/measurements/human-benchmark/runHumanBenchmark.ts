import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  SELECTOR_ABLATION_NAMES,
  SELECTOR_ABLATIONS,
  selectionTemperature,
  useMoveSelector,
  type SelectorAblation,
} from '@/composables/useMoveSelector'
import type { HumanMovePolicy } from '@/utils/humanMovePolicy'
import { countPieces } from '@/measurements/shared/puzzleCatalog'
import { createTablebaseClient } from '@/measurements/shared/tablebaseClient'
import {
  createWasmStockfishEngine,
  defaultWasmEngineThreads,
} from '@/measurements/shared/wasmStockfishEngine'
import { createOnnxMaia3Policy, maia3ModelPath } from '@/measurements/shared/onnxHumanPolicy'
import { withoutCandidateLogging } from '@/measurements/shared/quietConsole'
import { TABLEBASE_MAX_PIECES } from '@/measurements/engine-playout/enginePlayout'
import { formatDuration } from '@/measurements/engine-playout/runEnginePlayout'
import { parseBenchmark, playerColorOf } from './humanBenchmark'
import { formatHumanBenchmarkReport, type SelectorRuns } from './humanBenchmarkReport'

export const BENCHMARK_FILE = 'human-benchmark.txt'
export const DEFAULT_RUNS = 10

export interface HumanBenchmarkOptions {
  frontendRoot: string
  benchmarkFile?: string
  runs?: number
  selectors?: SelectorAblation[]
  threads?: number
  minTablebaseRequestIntervalMs?: number
}

// What the board plays on a rated attempt — the first try, before a retry loosens it
const IS_RATED_ATTEMPT = true

export async function runHumanBenchmark(options: HumanBenchmarkOptions): Promise<void> {
  const benchmarkPath = path.resolve(options.frontendRoot, options.benchmarkFile ?? BENCHMARK_FILE)
  const positions = parseBenchmark(readFileSync(benchmarkPath, 'utf8'))
  const runs = options.runs ?? DEFAULT_RUNS
  const selectors = options.selectors ?? SELECTOR_ABLATION_NAMES

  const tablebase = createTablebaseClient(
    path.join(options.frontendRoot, '.tablebase-cache'),
    options.minTablebaseRequestIntervalMs,
  )
  tablebase.installFetchInterception()
  const engine = createWasmStockfishEngine(
    options.frontendRoot,
    options.threads ?? defaultWasmEngineThreads(),
  )
  const needsHumanPolicy = selectors.some(
    (selector) => SELECTOR_ABLATIONS[selector].candidateSource === 'human-policy',
  )
  const humanPolicy: HumanMovePolicy | null = needsHumanPolicy
    ? await createOnnxMaia3Policy(maia3ModelPath(options.frontendRoot))
    : null

  console.log(
    `Human benchmark: ${positions.length} positions × ${runs} runs × ${selectors.length} ` +
      `selectors (${selectors.join(', ')}), at the rated-attempt temperature\n`,
  )

  const results: SelectorRuns[] = selectors.map((selector) => ({
    selector,
    runsByPosition: positions.map(() => []),
  }))
  const startedAt = performance.now()
  try {
    for (let run = 0; run < runs; run++) {
      for (const [index, position] of positions.entries()) {
        // Like the app, the selector only uses a tablebase answer that beats its own search;
        // warming the cache first makes that race come out the same way every run
        const queryTablebase = countPieces(position.fen) <= TABLEBASE_MAX_PIECES
        if (queryTablebase) await tablebase.lookup(position.fen)

        // The engine's hash carries over from one search to the next, so whichever selector
        // goes second in a position searches it warm. Rotating the order spreads that evenly.
        for (let turn = 0; turn < results.length; turn++) {
          const selectorRuns = results[(run + turn) % results.length]!
          const moveSelector = useMoveSelector(
            engine,
            SELECTOR_ABLATIONS[selectorRuns.selector],
            humanPolicy,
          )
          const selection = await withoutCandidateLogging(() =>
            moveSelector.getBestMove(position.fen, [], position.fen, {
              temperature: selectionTemperature(position.fen, IS_RATED_ATTEMPT),
              isPremove: false,
              playerColor: playerColorOf(position.fen),
              queryTablebase,
            }),
          )
          selectorRuns.runsByPosition[index]!.push(selection.moveProbabilities)
        }
        console.log(
          `run ${run + 1}/${runs}, position ${index + 1}/${positions.length} ` +
            `(${formatDuration(performance.now() - startedAt)} elapsed)`,
        )
      }
    }
  } finally {
    engine.quit()
  }

  console.log(`\n${formatHumanBenchmarkReport(positions, results)}`)
}
