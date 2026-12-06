import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm'
import { MAIA3_BOARD_SQUARES, MAIA3_PIECE_CHANNELS } from '@/utils/maia3Encoding'
import type { Maia3WorkerReply, Maia3WorkerRequest } from '@/workers/maia3WorkerProtocol'

// Runs Maia-3 off the main thread, so a forward pass never stalls the board. One thread:
// Stockfish already claims the cores it is given, and a pass takes ~100 ms on one.
env.wasm.numThreads = 1

let session: InferenceSession | null = null

function reply(message: Maia3WorkerReply, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer })
}

async function fetchModel(partUrls: string[], byteLength: number): Promise<Uint8Array> {
  const parts = await Promise.all(
    partUrls.map(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    }),
  )
  const model = new Uint8Array(byteLength)
  let offset = 0
  for (const part of parts) {
    model.set(part, offset)
    offset += part.length
  }
  if (offset !== byteLength) throw new Error(`Model is ${offset} bytes, expected ${byteLength}`)
  return model
}

async function load(partUrls: string[], byteLength: number): Promise<void> {
  session = await InferenceSession.create(await fetchModel(partUrls, byteLength), {
    executionProviders: ['wasm'],
    // The fp16 export's model card warns against the extended fusions (a LayerNorm fusion
    // across its fp16 casts is wrong), so only the basic graph optimizations are applied
    graphOptimizationLevel: 'basic',
  })
}

async function infer(tokens: Float32Array, selfElo: number, opponentElo: number) {
  if (!session) throw new Error('Maia-3 model is not loaded')
  const outputs = await session.run({
    tokens: new Tensor('float32', tokens, [1, MAIA3_BOARD_SQUARES, MAIA3_PIECE_CHANNELS]),
    elo_self: new Tensor('float32', Float32Array.of(selfElo), [1]),
    elo_oppo: new Tensor('float32', Float32Array.of(opponentElo), [1]),
  })
  return outputs.logits_move!.data as Float32Array
}

self.onmessage = async (event: MessageEvent<Maia3WorkerRequest>) => {
  const request = event.data
  try {
    if (request.type === 'load') {
      await load(request.partUrls, request.byteLength)
      reply({ type: 'loaded' })
    } else {
      const logits = await infer(request.tokens, request.selfElo, request.opponentElo)
      reply({ type: 'logits', id: request.id, logits }, [logits.buffer])
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    reply(
      request.type === 'load'
        ? { type: 'load-failed', message }
        : { type: 'inference-failed', id: request.id, message },
    )
  }
}
