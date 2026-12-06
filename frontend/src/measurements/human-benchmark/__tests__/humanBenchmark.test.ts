// @vitest-environment node
import { describe, expect, it } from 'vite-plus/test'
import { acceptedMoveProbability, parseBenchmark, playerColorOf } from '../humanBenchmark'

const KING_AND_PAWNS = '8/4k3/3p4/6K1/3PP3/8/8/8 b - - 3 2'

describe('parseBenchmark', () => {
  it('reads one position per line, skipping blank lines and comments', () => {
    const positions = parseBenchmark(
      `# black should keep the opposition\n\n${KING_AND_PAWNS} Ke6, Kf7\n8/4k3/6P1/5K2/8/8/8/8 b - - 2 3 Ke8`,
    )
    expect(
      positions.map(({ lineNumber, fen, expectation }) => ({ lineNumber, fen, expectation })),
    ).toEqual([
      { lineNumber: 3, fen: KING_AND_PAWNS, expectation: 'Ke6, Kf7' },
      { lineNumber: 4, fen: '8/4k3/6P1/5K2/8/8/8/8 b - - 2 3', expectation: 'Ke8' },
    ])
  })

  it('accepts exactly the listed moves', () => {
    const [position] = parseBenchmark(`${KING_AND_PAWNS} Ke6, Kf7`)
    expect(position!.accepts('e7e6')).toBe(true)
    expect(position!.accepts('e7f7')).toBe(true)
    expect(position!.accepts('e7d7')).toBe(false)
  })

  it('accepts everything but the !excluded moves', () => {
    const [position] = parseBenchmark('8/7p/5p2/P2k4/5P2/8/4K2P/8 b - - 0 4 !Ke4')
    expect(position!.accepts('d5e4')).toBe(false)
    expect(position!.accepts('d5c5')).toBe(true)
  })

  it('names the line of an illegal move', () => {
    expect(() => parseBenchmark(`\n${KING_AND_PAWNS} Ke5`)).toThrow(/line 2: "Ke5" is not a legal/)
  })

  it('rejects a line mixing accepted and excluded moves', () => {
    expect(() => parseBenchmark(`${KING_AND_PAWNS} Ke6, !Kf7`)).toThrow(/mixes/)
  })

  it('rejects a line without an expected move', () => {
    expect(() => parseBenchmark(KING_AND_PAWNS)).toThrow(/no expected move/)
  })
})

describe('acceptedMoveProbability', () => {
  it('sums the probability of every accepted move', () => {
    const [position] = parseBenchmark(`${KING_AND_PAWNS} Ke6, Kf7`)
    const probabilities = new Map([
      ['e7e6', 0.82],
      ['e7f7', 0.05],
      ['e7d7', 0.13],
    ])
    expect(acceptedMoveProbability(position!, probabilities)).toBeCloseTo(0.87)
  })

  it('scores a selection that found no move as a miss', () => {
    const [position] = parseBenchmark('8/7p/5p2/P2k4/5P2/8/4K2P/8 b - - 0 4 !Ke4')
    expect(acceptedMoveProbability(position!, new Map())).toBe(0)
  })
})

describe('playerColorOf', () => {
  it('is the side not to move', () => {
    expect(playerColorOf(KING_AND_PAWNS)).toBe('white')
  })
})
