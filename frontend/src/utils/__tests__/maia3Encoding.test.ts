import { describe, expect, it } from 'vite-plus/test'
import {
  encodeMaia3Tokens,
  legalMoveProbabilities,
  maia3MoveIndex,
  MAIA3_MOVE_VOCABULARY_SIZE,
  MAIA3_PIECE_CHANNELS,
  mirrorUci,
} from '@/utils/maia3Encoding'
import { proposeHumanCandidates } from '@/utils/humanMovePolicy'

function channelsAt(tokens: Float32Array, square: number): number[] {
  const start = square * MAIA3_PIECE_CHANNELS
  return Array.from(tokens.subarray(start, start + MAIA3_PIECE_CHANNELS), (value, channel) =>
    value === 1 ? channel : -1,
  ).filter((channel) => channel !== -1)
}

describe('maia3 encoding', () => {
  it("puts the mover's pieces in channels 0–5 and the opponent's in 6–11", () => {
    const tokens = encodeMaia3Tokens('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')
    expect(channelsAt(tokens, 4)).toEqual([5]) // e1: own king
    expect(channelsAt(tokens, 12)).toEqual([0]) // e2: own pawn
    expect(channelsAt(tokens, 60)).toEqual([11]) // e8: opponent king
    expect(tokens.reduce((sum, value) => sum + value, 0)).toBe(3)
  })

  it('mirrors the board and swaps colours with Black to move', () => {
    // Black's pawn on e7 becomes "own pawn on e2", White's king on e1 an opponent king on e8
    const tokens = encodeMaia3Tokens('4k3/4p3/8/8/8/8/8/4K3 b - - 0 1')
    expect(channelsAt(tokens, 12)).toEqual([0])
    expect(channelsAt(tokens, 4)).toEqual([5])
    expect(channelsAt(tokens, 60)).toEqual([11])
  })

  it('indexes moves as from × 64 + to, with promotions after the 4096 plain moves', () => {
    expect(maia3MoveIndex('a1a2')).toBe(8)
    expect(maia3MoveIndex('e2e4')).toBe(12 * 64 + 28)
    expect(maia3MoveIndex('a7a8q')).toBe(4096)
    expect(maia3MoveIndex('h7g8n')).toBe(4096 + 7 * 32 + 6 * 4 + 3)
    expect(maia3MoveIndex('h7h8n')).toBe(MAIA3_MOVE_VOCABULARY_SIZE - 1)
  })

  it('mirrors moves vertically, keeping the promotion piece', () => {
    expect(mirrorUci('b2b1q')).toBe('b7b8q')
    expect(mirrorUci('e8g8')).toBe('e1g1')
  })

  it("reads Black's moves from the mirrored vocabulary and normalizes over legal moves only", () => {
    const fen = '8/8/8/8/8/2K5/1p6/2k5 b - - 0 1'
    const logits = new Float32Array(MAIA3_MOVE_VOCABULARY_SIZE)
    logits[maia3MoveIndex('b7b8q')] = 10 // b2b1q, seen from Black's side
    logits[maia3MoveIndex('a1a2')] = 50 // no legal move maps here, so it must be ignored
    const probabilities = legalMoveProbabilities(fen, logits)
    const total = [...probabilities.values()].reduce((sum, p) => sum + p, 0)
    expect(total).toBeCloseTo(1)
    expect([...probabilities].sort((a, b) => b[1] - a[1])[0]![0]).toBe('b2b1q')
  })
})

describe('proposeHumanCandidates', () => {
  it('keeps the most likely moves until they cover 95%', () => {
    const proposed = proposeHumanCandidates(
      new Map([
        ['a', 0.02],
        ['b', 0.6],
        ['c', 0.36],
        ['d', 0.02],
      ]),
    )
    expect(proposed).toEqual(['b', 'c'])
  })

  it('drops moves below 1% and caps the set at five', () => {
    const flat = new Map(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((uci) => [uci, 1 / 7]))
    expect(proposeHumanCandidates(flat)).toHaveLength(5)
    const peaked = new Map([
      ['a', 0.9],
      ['b', 0.009],
      ['c', 0.009],
    ])
    expect(proposeHumanCandidates(peaked)).toEqual(['a'])
  })
})
