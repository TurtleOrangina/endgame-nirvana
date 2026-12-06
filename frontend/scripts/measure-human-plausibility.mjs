#!/usr/bin/env node
// Scores how human the defender's moves were in one or more finished engine-playout runs,
// by Maia-3's probability of each move played. Reads the per-ply detail in .playout-runs/, so
// it works on any run, including ones recorded before the maia-* defenders existed. See
// src/measurements/engine-playout/humanPlausibility.ts.
import { parseArgs } from 'node:util'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'

const frontendRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
// Build-time defines the app's engine module reads at import; nothing here runs the engine
globalThis.__STOCKFISH_ENGINE_BASE_PATH__ = '/engines/'
globalThis.__APP_BUILD_ID__ = 'human-plausibility'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { help: { type: 'boolean', default: false } },
})

if (values.help || positionals.length === 0) {
  console.log(`Usage: node scripts/measure-human-plausibility.mjs <run.jsonl> [<run.jsonl> …]

  Paths are relative to frontend/, e.g.
    node scripts/measure-human-plausibility.mjs .playout-runs/run.jsonl \\
      .playout-runs/run-maia-full.jsonl .playout-runs/run-maia-pure.jsonl

  Needs the Maia-3 model: node scripts/fetch-maia-model.mjs
`)
  process.exit(positionals.length === 0 && !values.help ? 1 : 0)
}

const jiti = createJiti(import.meta.url, { alias: { '@': join(frontendRoot, 'src') } })
const { reportHumanPlausibility } = await jiti.import(
  '../src/measurements/engine-playout/humanPlausibility.ts',
)
await reportHumanPlausibility({ frontendRoot, detailFiles: positionals })
