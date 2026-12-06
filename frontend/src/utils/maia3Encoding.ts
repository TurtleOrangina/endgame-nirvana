import { Chess, type PieceSymbol } from 'chess.js'

/**
 * Maia-3's input and output encodings, ported from the upstream reference
 * (github.com/CSSLab/maia3: `maia3/dataset.py` `tokenize_board`, `maia3/utils.py`
 * `get_all_possible_moves` / `mirror_move`). Kept pure and free of any inference runtime so
 * the browser and the Node measurement run the identical encoding.
 *
 * Everything is in the side to move's frame: with Black to move the board is mirrored
 * vertically and the colours swapped, and the predicted moves are mirrored back.
 */

export const MAIA3_BOARD_SQUARES = 64
export const MAIA3_PIECE_CHANNELS = 12
// 64 × 64 from/to pairs, then 8 × 8 × 4 promotions (always rank 7 → 8 in the mover's frame)
export const MAIA3_MOVE_VOCABULARY_SIZE = 64 * 64 + 8 * 8 * 4

const PIECE_CHANNEL_OFFSET: Record<PieceSymbol, number> = {
  p: 0,
  n: 1,
  b: 2,
  r: 3,
  q: 4,
  k: 5,
}
const PROMOTION_PIECE_ORDER = ['q', 'r', 'b', 'n'] as const
const OPPONENT_CHANNEL_OFFSET = 6
const FILES = 'abcdefgh'

// a1 = 0, b1 = 1, …, h8 = 63 — python-chess's square numbering
function squareIndex(square: string): number {
  return FILES.indexOf(square[0]!) + 8 * (Number(square[1]) - 1)
}

function mirrorSquare(square: string): string {
  return `${square[0]}${9 - Number(square[1])}`
}

export function mirrorUci(uci: string): string {
  return mirrorSquare(uci.slice(0, 2)) + mirrorSquare(uci.slice(2, 4)) + uci.slice(4)
}

/**
 * The `tokens` input: a flat `[64, 12]` one-hot of the pieces, from the side to move's
 * perspective — the mover's pieces in channels 0–5 (P N B R Q K), the opponent's in 6–11.
 */
export function encodeMaia3Tokens(fen: string): Float32Array {
  const chess = new Chess(fen)
  const moverIsBlack = chess.turn() === 'b'
  const tokens = new Float32Array(MAIA3_BOARD_SQUARES * MAIA3_PIECE_CHANNELS)
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece) continue
      const square = squareIndex(piece.square)
      const squareInMoverFrame = moverIsBlack ? square ^ 56 : square
      const isOpponentPiece = piece.color !== chess.turn()
      const channel =
        PIECE_CHANNEL_OFFSET[piece.type] + (isOpponentPiece ? OPPONENT_CHANNEL_OFFSET : 0)
      tokens[squareInMoverFrame * MAIA3_PIECE_CHANNELS + channel] = 1
    }
  }
  return tokens
}

/** Index of a move, given in the mover's frame, in the 4352-entry policy vocabulary. */
export function maia3MoveIndex(uciInMoverFrame: string): number {
  const from = squareIndex(uciInMoverFrame.slice(0, 2))
  const to = squareIndex(uciInMoverFrame.slice(2, 4))
  const promotion = uciInMoverFrame[4]
  if (!promotion) return from * 64 + to
  const promotionIndex = PROMOTION_PIECE_ORDER.indexOf(
    promotion as (typeof PROMOTION_PIECE_ORDER)[number],
  )
  return 64 * 64 + (from % 8) * 32 + (to % 8) * 4 + promotionIndex
}

/**
 * Turns the raw `logits_move` output into a probability for every legal move (real-board
 * UCI), via a softmax over the legal moves only — the masking the upstream engine applies.
 */
export function legalMoveProbabilities(fen: string, moveLogits: Float32Array): Map<string, number> {
  const chess = new Chess(fen)
  const moverIsBlack = chess.turn() === 'b'
  const legalMoves = chess
    .moves({ verbose: true })
    .map((move) => move.from + move.to + (move.promotion ?? ''))
  const logits = legalMoves.map(
    (uci) => moveLogits[maia3MoveIndex(moverIsBlack ? mirrorUci(uci) : uci)]!,
  )
  const maxLogit = Math.max(...logits)
  const exponentials = logits.map((logit) => Math.exp(logit - maxLogit))
  const total = exponentials.reduce((sum, value) => sum + value, 0)
  return new Map(legalMoves.map((uci, i) => [uci, exponentials[i]! / total]))
}
