import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

/**
 * The Maia-3 human move model (AGPL-3.0, github.com/CSSLab/maia3): the bqrio/maia3-onnx
 * export of the official UofTCSSLab/Maia3-23M checkpoint, fp16 weights with float32 inputs
 * and outputs. Shared by the measurement's download script and the production build, so
 * both run the very file the engine-playout measurement graded.
 *
 * Pinned to a repository revision and checked against its SHA-256: the build downloads it
 * on a fresh checkout, and a silently re-exported model would ship an opponent nobody
 * measured.
 */
export const MAIA3_MODEL_FILE = 'maia3-23m.fp16.onnx'
const MAIA3_MODEL_REVISION = '923df9a2e9396b54a09b168bb858ebbd5e5b76bc'
const MAIA3_MODEL_URL = `https://huggingface.co/bqrio/maia3-onnx/resolve/${MAIA3_MODEL_REVISION}/${MAIA3_MODEL_FILE}`
const MAIA3_MODEL_SHA256 = 'c093e4c54ead1ca51a4a52135c0f21f64b8639a0469d128fea0d0cdeb6fac1c7'

// Cloudflare's static assets are capped at 25 MiB per file, and the model is ~44 MiB, so it
// is published in parts the browser joins back together. Comfortably below the cap.
const MODEL_PART_BYTES = 20 * 1024 * 1024

export function maiaModelPath(frontendRoot: string): string {
  return path.join(frontendRoot, '.maia-models', MAIA3_MODEL_FILE)
}

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Downloads the pinned model into `.maia-models/` unless a verified copy is already there. */
export async function ensureMaiaModel(frontendRoot: string): Promise<string> {
  const modelPath = maiaModelPath(frontendRoot)
  if (existsSync(modelPath)) {
    if (sha256Of(readFileSync(modelPath)) === MAIA3_MODEL_SHA256) return modelPath
    throw new Error(
      `${modelPath} does not match the pinned Maia-3 model (SHA-256 ${MAIA3_MODEL_SHA256}). ` +
        'Delete it and build again to download the right one.',
    )
  }

  mkdirSync(path.dirname(modelPath), { recursive: true })
  console.log(`[maia] Downloading ${MAIA3_MODEL_URL} …`)
  const response = await fetch(MAIA3_MODEL_URL)
  if (!response.ok) throw new Error(`Maia-3 model download failed: HTTP ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const digest = sha256Of(bytes)
  if (digest !== MAIA3_MODEL_SHA256) {
    throw new Error(`Downloaded Maia-3 model has SHA-256 ${digest}, expected ${MAIA3_MODEL_SHA256}`)
  }
  // Written under a temporary name so an interrupted write never passes for the model
  const partialPath = `${modelPath}.partial`
  writeFileSync(partialPath, bytes)
  renameSync(partialPath, modelPath)
  console.log(`[maia] Saved ${modelPath}`)
  return modelPath
}

export interface MaiaModelAssets {
  // Served paths of the parts, in order; their concatenation is the model
  partUrls: string[]
  byteLength: number
}

/**
 * Splits the model into parts under `public/models/<content hash>/`, removing any earlier
 * version, and returns where the client finds them. The directory is content-hashed so the
 * parts can be served immutable (see public/_headers).
 */
export async function stageMaiaModelAssets(frontendRoot: string): Promise<MaiaModelAssets> {
  const model = readFileSync(await ensureMaiaModel(frontendRoot))
  const version = MAIA3_MODEL_SHA256.slice(0, 10)
  const modelsRoot = path.join(frontendRoot, 'public', 'models')
  const destDir = path.join(modelsRoot, version)
  mkdirSync(destDir, { recursive: true })
  for (const entry of readdirSync(modelsRoot)) {
    if (entry !== version) rmSync(path.join(modelsRoot, entry), { recursive: true })
  }

  const partUrls: string[] = []
  for (let offset = 0, index = 0; offset < model.length; offset += MODEL_PART_BYTES, index++) {
    const partName = `maia3.part${index}`
    const partPath = path.join(destDir, partName)
    const part = model.subarray(offset, offset + MODEL_PART_BYTES)
    // A part left behind by an interrupted build would otherwise be reused as is, and the
    // directory, named after the model, never changes to flush it out
    const isStagedIntact = existsSync(partPath) && statSync(partPath).size === part.length
    if (!isStagedIntact) writeFileSync(partPath, part)
    partUrls.push(`/models/${version}/${partName}`)
  }
  return { partUrls, byteLength: model.length }
}
