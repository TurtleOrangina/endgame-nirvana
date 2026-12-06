#!/usr/bin/env node
// Downloads the Maia-3 ONNX model into .maia-models/ (gitignored): what the engine-playout
// measurement's `maia-*` defenders run on, and what the production build splits into
// public/models/. The pinned revision and checksum live in scripts/maiaModelAssets.ts.
// Maia-3 is AGPL-3.0 (github.com/CSSLab/maia3).
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'

const frontendRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const jiti = createJiti(import.meta.url)
const { ensureMaiaModel } = await jiti.import('./maiaModelAssets.ts')

console.log(`Model at ${await ensureMaiaModel(frontendRoot)}`)
