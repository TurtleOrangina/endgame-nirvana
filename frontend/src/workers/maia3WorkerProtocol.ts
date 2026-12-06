// The messages between useMaia3Policy and maia3.worker.ts

export type Maia3WorkerRequest =
  | { type: 'load'; partUrls: string[]; byteLength: number }
  | { type: 'infer'; id: number; tokens: Float32Array; selfElo: number; opponentElo: number }

export type Maia3WorkerReply =
  | { type: 'loaded' }
  | { type: 'load-failed'; message: string }
  | { type: 'logits'; id: number; logits: Float32Array }
  | { type: 'inference-failed'; id: number; message: string }
