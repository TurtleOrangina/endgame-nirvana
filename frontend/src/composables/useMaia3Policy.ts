import { watch } from 'vue'
import { useStockfishEngine } from '@/composables/useStockfishEngine'
import { createMaia3Policy, type HumanMovePolicy } from '@/utils/humanMovePolicy'
import type { Maia3WorkerReply, Maia3WorkerRequest } from '@/workers/maia3WorkerProtocol'

// A forward pass takes ~100 ms; a worker that hasn't answered by this deadline is taken to
// have hung, and is given up on like one that crashed, so it can't hold every later reply
// of the board hostage
const INFERENCE_TIMEOUT_MS = 3_000

interface PendingInference {
  resolve: (logits: Float32Array) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

let instance: HumanMovePolicy | null = null

function createBrowserMaia3Policy(): HumanMovePolicy {
  let worker: Worker | null = null
  let ready = false
  let nextInferenceId = 0
  const pendingInferences = new Map<number, PendingInference>()

  function post(request: Maia3WorkerRequest, transfer: Transferable[] = []): void {
    worker?.postMessage(request, transfer)
  }

  // Not retried within the session: the selector plays from the engine's lines instead, and
  // the next visit tries again
  function abandonWorker(message: string): void {
    console.warn(`Maia-3 model failed (${message}), selecting from the engine`)
    ready = false
    worker?.terminate()
    worker = null
    for (const pending of pendingInferences.values()) {
      clearTimeout(pending.timeout)
      pending.reject(new Error(message))
    }
    pendingInferences.clear()
  }

  function onReply(reply: Maia3WorkerReply): void {
    if (reply.type === 'loaded') {
      ready = true
    } else if (reply.type === 'load-failed') {
      // Also a worker crash after loading
      abandonWorker(reply.message)
    } else {
      const pending = pendingInferences.get(reply.id)
      if (!pending) return
      clearTimeout(pending.timeout)
      pendingInferences.delete(reply.id)
      if (reply.type === 'logits') pending.resolve(reply.logits)
      else pending.reject(new Error(reply.message))
    }
  }

  function startLoading(): void {
    const assets = __MAIA_MODEL_ASSETS__
    if (!assets) return
    worker = new Worker(new URL('../workers/maia3.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<Maia3WorkerReply>) => onReply(event.data)
    worker.onerror = (event) => onReply({ type: 'load-failed', message: event.message })
    post({ type: 'load', partUrls: assets.partUrls, byteLength: assets.byteLength })
  }

  // The model is ~44 MB, six times the engine: it waits until the engine is in, so the
  // board's first opponent move never queues behind it. Until then the selector plays
  // from the engine's lines.
  const engine = useStockfishEngine()
  if (engine.isReady.value) {
    startLoading()
  } else {
    const stopWatching = watch(engine.isReady, (engineReady) => {
      if (!engineReady) return
      stopWatching()
      startLoading()
    })
  }

  return createMaia3Policy(
    (tokens, selfElo, opponentElo) =>
      new Promise<Float32Array>((resolve, reject) => {
        if (!worker) {
          reject(new Error('Maia-3 model is not loaded'))
          return
        }
        const id = nextInferenceId++
        const timeout = setTimeout(
          () => abandonWorker(`no answer within ${INFERENCE_TIMEOUT_MS} ms`),
          INFERENCE_TIMEOUT_MS,
        )
        pendingInferences.set(id, { resolve, reject, timeout })
        post({ type: 'infer', id, tokens, selfElo, opponentElo }, [tokens.buffer])
      }),
    () => ready,
  )
}

/** The app's shared Maia-3 policy, loaded in a Web Worker once the engine is ready. */
export function useMaia3Policy(): HumanMovePolicy {
  instance ??= createBrowserMaia3Policy()
  return instance
}
