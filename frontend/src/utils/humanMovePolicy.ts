import { encodeMaia3Tokens, legalMoveProbabilities } from '@/utils/maia3Encoding'

/**
 * A model of which moves a strong human would play — the "System 1" half of the move
 * selection, where Stockfish and the tablebase remain the judge of whether a move holds the
 * outcome. Injectable like the engine, so the engine-playout measurement can run the same
 * selection under Node with a native inference runtime.
 */
export interface HumanMovePolicy {
  // False while the model is still loading (or failed to): the selection then falls back to
  // the engine's lines instead of waiting for it
  isReady(): boolean
  // Probability of every legal move in the position, keyed by UCI. Must settle: the selection
  // waits for it without a deadline of its own, so an implementation that can hang (the
  // browser's Web Worker) rejects on its own timeout
  getMoveProbabilities(fen: string): Promise<Map<string, number>>
}

// The strongest level the model is meaningful at: Maia-3 blends two Elo embeddings linearly
// over 0–5000, but it was trained on Lichess games, and 2600 is the top of the range its
// own site offers. Used for both sides — a master defending against a master.
export const HUMAN_POLICY_ELO = 2600

/** Runs one Maia-3 forward pass: `tokens [1,64,12]`, both Elos → `logits_move [1,4352]`. */
export type Maia3Inference = (
  tokens: Float32Array,
  selfElo: number,
  opponentElo: number,
) => Promise<Float32Array>

export function createMaia3Policy(
  runInference: Maia3Inference,
  isReady: () => boolean = () => true,
  elo: number = HUMAN_POLICY_ELO,
): HumanMovePolicy {
  return {
    isReady,
    async getMoveProbabilities(fen) {
      const moveLogits = await runInference(encodeMaia3Tokens(fen), elo, elo)
      return legalMoveProbabilities(fen, moveLogits)
    },
  }
}

// How much of the model's probability the proposed candidates must cover, how many of them
// at most (the MultiPV the engine-led selection searches), and the least likely move still
// worth proposing — a move a 2600 plays less than 1% of the time is not a human choice
const PROPOSAL_PROBABILITY_COVERAGE = 0.95
export const MAX_HUMAN_CANDIDATES = 5
const MIN_HUMAN_CANDIDATE_PROBABILITY = 0.01

/**
 * The moves a strong human would seriously consider, most likely first: the smallest set
 * covering PROPOSAL_PROBABILITY_COVERAGE of the policy, capped at MAX_HUMAN_CANDIDATES and
 * with near-zero moves dropped. Never empty when the position has a legal move.
 */
export function proposeHumanCandidates(probabilities: Map<string, number>): string[] {
  const byLikelihood = [...probabilities].sort((a, b) => b[1] - a[1])
  const proposed: string[] = []
  let covered = 0
  for (const [uci, probability] of byLikelihood) {
    if (proposed.length >= MAX_HUMAN_CANDIDATES || covered >= PROPOSAL_PROBABILITY_COVERAGE) break
    if (proposed.length > 0 && probability < MIN_HUMAN_CANDIDATE_PROBABILITY) break
    proposed.push(uci)
    covered += probability
  }
  return proposed
}
