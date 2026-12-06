#!/usr/bin/env node
// Scores each move selector against human judgments of what a good opponent plays: the
// positions in human-benchmark.txt, each asked of every selector several times, scored by
// the probability the selector gives the accepted moves. See
// src/measurements/human-benchmark/README.md.
import { parseArgs } from 'node:util'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'

const frontendRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
// Build-time defines the app's engine module reads at import; the WASM build is driven as a
// child process here and needs neither
globalThis.__STOCKFISH_ENGINE_BASE_PATH__ = '/engines/'
globalThis.__APP_BUILD_ID__ = 'human-benchmark'

const { values } = parseArgs({
  options: {
    file: { type: 'string' },
    runs: { type: 'string' },
    selectors: { type: 'string' },
    threads: { type: 'string' },
    'request-interval': { type: 'string' },
    help: { type: 'boolean', default: false },
  },
})

const jiti = createJiti(import.meta.url, { alias: { '@': join(frontendRoot, 'src') } })
const { runHumanBenchmark, BENCHMARK_FILE, DEFAULT_RUNS } = await jiti.import(
  '../src/measurements/human-benchmark/runHumanBenchmark.ts',
)
const { SELECTOR_ABLATION_NAMES } = await jiti.import('../src/composables/useMoveSelector.ts')

if (values.help) {
  console.log(`Usage: node scripts/measure-human-benchmark.mjs [options]

  --file <path>            benchmark positions, relative to frontend/ (default ${BENCHMARK_FILE})
  --runs <n>               times each selector is asked each position (default ${DEFAULT_RUNS});
                           the engine searches by time, so its lines differ between runs
  --selectors <a,b,…>      which selectors to score (default all: ${SELECTOR_ABLATION_NAMES.join(', ')})
  --threads <n>            WASM Stockfish threads — defaults to the app's own formula
  --request-interval <ms>  minimum spacing between Lichess tablebase requests

  The maia-* selectors need the model: node scripts/fetch-maia-model.mjs
`)
  process.exit(0)
}

const selectors = values.selectors?.split(',').map((name) => name.trim())
const unknown = selectors?.filter((name) => !SELECTOR_ABLATION_NAMES.includes(name)) ?? []
if (unknown.length > 0) {
  console.error(
    `Unknown selector ${unknown.join(', ')}; expected some of ${SELECTOR_ABLATION_NAMES.join(', ')}`,
  )
  process.exit(1)
}

const optionalNumber = (value) => (value === undefined ? undefined : Number(value))

// A malformed benchmark line and a missing model are both for the operator to fix, not
// bugs to read a stack trace for
try {
  await runHumanBenchmark({
    frontendRoot,
    benchmarkFile: values.file,
    runs: optionalNumber(values.runs),
    selectors,
    threads: optionalNumber(values.threads),
    minTablebaseRequestIntervalMs: optionalNumber(values['request-interval']),
  })
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
