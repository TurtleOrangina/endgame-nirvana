import { existsSync } from 'node:fs'
import { InferenceSession, Tensor } from 'onnxruntime-node'
// Fetched by scripts/fetch-maia-model.mjs (or the build); gitignored like the tablebase cache
export { maiaModelPath as maia3ModelPath } from '../../../scripts/maiaModelAssets'
import { createMaia3Policy, type HumanMovePolicy } from '@/utils/humanMovePolicy'
import { MAIA3_BOARD_SQUARES, MAIA3_PIECE_CHANNELS } from '@/utils/maia3Encoding'

// The defender's Stockfish already saturates its share of the cores; a forward pass of the
// 23M model is ~50 ms single-threaded, small next to the 400 ms search it accompanies, so it
// is kept from competing for the cores the two engines' timings depend on.
const INFERENCE_THREADS = 1

export function assertMaia3ModelExists(modelPath: string): void {
  if (existsSync(modelPath)) return
  throw new Error(
    `No Maia-3 model at ${modelPath}. Run \`node scripts/fetch-maia-model.mjs\` first.`,
  )
}

export async function createOnnxMaia3Policy(modelPath: string): Promise<HumanMovePolicy> {
  assertMaia3ModelExists(modelPath)
  const session = await InferenceSession.create(modelPath, {
    intraOpNumThreads: INFERENCE_THREADS,
    interOpNumThreads: INFERENCE_THREADS,
    // The fp16 export's model card warns against the extended fusions (a LayerNorm fusion
    // across its fp16 casts is wrong), so only the basic graph optimizations are applied
    graphOptimizationLevel: 'basic',
  })
  return createMaia3Policy(async (tokens, selfElo, opponentElo) => {
    const outputs = await session.run({
      tokens: new Tensor('float32', tokens, [1, MAIA3_BOARD_SQUARES, MAIA3_PIECE_CHANNELS]),
      elo_self: new Tensor('float32', Float32Array.of(selfElo), [1]),
      elo_oppo: new Tensor('float32', Float32Array.of(opponentElo), [1]),
    })
    return outputs.logits_move!.data as Float32Array
  })
}
