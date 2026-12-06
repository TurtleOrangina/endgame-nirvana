import { Chess } from 'chess.js'
import type { PlayerColor } from '@/types'

/**
 * A position where a person judged which replies a good computer opponent should play: the
 * side to move is the computer, and the expected moves are written in SAN after the FEN.
 *
 *   <fen> Ke6, Kf7   either move is fine
 *   <fen> !Ke4       anything except Ke4 is fine
 */
export interface BenchmarkPosition {
  lineNumber: number
  fen: string
  // The expectation as written in the file, for the report
  expectation: string
  // Whether a reply (UCI) is one the judgment accepts
  accepts: (uci: string) => boolean
}

const FEN_FIELD_COUNT = 6
const EXCLUDED_MOVE_PREFIX = '!'

function parseError(lineNumber: number, message: string): Error {
  return new Error(`human benchmark line ${lineNumber}: ${message}`)
}

function sanToUci(fen: string, san: string, lineNumber: number): string {
  try {
    const move = new Chess(fen).move(san)
    return move.from + move.to + (move.promotion ?? '')
  } catch {
    throw parseError(lineNumber, `"${san}" is not a legal move in ${fen}`)
  }
}

function parsePosition(line: string, lineNumber: number): BenchmarkPosition {
  const fields = line.split(/\s+/)
  const fen = fields.slice(0, FEN_FIELD_COUNT).join(' ')
  try {
    new Chess(fen)
  } catch (error) {
    throw parseError(lineNumber, `invalid FEN "${fen}" (${(error as Error).message})`)
  }
  const expectation = fields.slice(FEN_FIELD_COUNT).join(' ')
  const moves = expectation
    .split(',')
    .map((move) => move.trim())
    .filter((move) => move.length > 0)
  if (moves.length === 0) throw parseError(lineNumber, 'no expected move after the FEN')

  const excluded = moves.filter((move) => move.startsWith(EXCLUDED_MOVE_PREFIX))
  if (excluded.length > 0 && excluded.length < moves.length) {
    throw parseError(lineNumber, 'mixes accepted moves with !excluded ones')
  }
  const listedUcis = new Set(
    moves.map((move) => sanToUci(fen, move.replace(EXCLUDED_MOVE_PREFIX, ''), lineNumber)),
  )
  const listsExcludedMoves = excluded.length > 0
  return {
    lineNumber,
    fen,
    expectation,
    accepts: (uci) => listedUcis.has(uci) !== listsExcludedMoves,
  }
}

// One position per line; blank lines and lines starting with # are skipped
export function parseBenchmark(text: string): BenchmarkPosition[] {
  return text.split('\n').flatMap((rawLine, index) => {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) return []
    return [parsePosition(line, index + 1)]
  })
}

// The computer is the side to move, so the player it defends against is the other one
export function playerColorOf(fen: string): PlayerColor {
  return new Chess(fen).turn() === 'w' ? 'black' : 'white'
}

/**
 * The chance the selection plays an accepted move: the summed probability of every accepted
 * move in its sampling distribution. Read off the distribution rather than sampled, so a run
 * measures the selection's preference without adding its dice as a second noise source.
 */
export function acceptedMoveProbability(
  position: BenchmarkPosition,
  moveProbabilities: ReadonlyMap<string, number>,
): number {
  let accepted = 0
  for (const [uci, probability] of moveProbabilities) {
    if (position.accepts(uci)) accepted += probability
  }
  return accepted
}
