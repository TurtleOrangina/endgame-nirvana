import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref } from 'vue'
import {
  ENGINE_LED_TUNING,
  PRODUCTION_TUNING,
  useMoveSelector,
  type MoveSelectionOptions,
  type SelectorTuning,
} from '@/composables/useMoveSelector'
import type { StockfishEngine } from '@/composables/useStockfishEngine'
import type { HumanMovePolicy } from '@/utils/humanMovePolicy'
import { MIN_TEMPERATURE } from '@/utils/weightedSample'
import type { EngineLine } from '@/types'

// K+P vs K with the defender (Black) to move — a draw with the right king moves. The scores
// below are stubbed; the FEN only has to make every move involved legal.
const FEN = '8/8/4k3/8/8/4K3/4P3/8 b - - 0 1'

const HOLDS = 0
const LOSES = -900

// What the unrestricted MultiPV search reports: two holding moves and one losing one
const ENGINE_SCORES: Record<string, number> = { e6e5: HOLDS, e6d5: HOLDS, e6f7: LOSES }
// Scores a `searchmoves` search reports for moves outside the engine's own top lines
const RESTRICTED_SCORES: Record<string, number> = { e6d6: HOLDS, e6f6: LOSES, e6d7: LOSES }

function line(uci: string, scoreCP: number, multipvIndex: number): EngineLine {
  return { moves: [uci], scoreCP, scoreMate: null, depth: 20, multipvIndex }
}

function createStubEngine(searchMovesRequests: string[][]): StockfishEngine {
  return {
    isReady: ref(true),
    isThinking: ref(false),
    downloadProgress: ref(null),
    getBestMoves: (_fen, _moves, _thinkingTimeMs, _multipv, searchMoves = []) => {
      if (searchMoves.length === 0) {
        return Promise.resolve(
          Object.entries(ENGINE_SCORES).map(([uci, score], i) => line(uci, score, i + 1)),
        )
      }
      searchMovesRequests.push(searchMoves)
      return Promise.resolve(searchMoves.map((uci, i) => line(uci, RESTRICTED_SCORES[uci]!, i + 1)))
    },
    getAnalysis: () => Promise.resolve([]),
    stopAnalysis: () => {},
    setThreadCount: () => {},
  }
}

function stubPolicy(probabilities: Record<string, number>): HumanMovePolicy & { calls: number } {
  const policy = {
    calls: 0,
    isReady: () => true,
    getMoveProbabilities: () => {
      policy.calls++
      return Promise.resolve(new Map(Object.entries(probabilities)))
    },
  }
  return policy
}

// Maia's prior alone decides, so the move played says directly which candidates survived
const HUMAN_ONLY: SelectorTuning = {
  ...ENGINE_LED_TUNING,
  candidateSource: 'human-policy',
  trickster: false,
  delayer: false,
  humanPriorExponent: 1,
}

const OPTIONS: MoveSelectionOptions = {
  temperature: MIN_TEMPERATURE,
  isPremove: false,
  playerColor: 'white',
  queryTablebase: false,
}

describe('move selector with human candidates', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("plays the most likely human move that holds, searching only the moves the engine's lines miss", async () => {
    const searchMovesRequests: string[][] = []
    // The losing e6f7 is Maia's favourite, e6d6 is outside the engine's top lines
    const policy = stubPolicy({ e6f7: 0.5, e6d6: 0.3, e6e5: 0.15, e6d5: 0.05 })
    const { getBestMove } = useMoveSelector(
      createStubEngine(searchMovesRequests),
      HUMAN_ONLY,
      policy,
    )

    const selection = await getBestMove(FEN, [], FEN, OPTIONS)

    expect(selection.bestmove).toBe('e6d6')
    expect(searchMovesRequests).toEqual([['e6d6']])
    // The position's evaluation still comes from the unrestricted search
    expect(selection.scoreCP).toBe(HOLDS)
    expect(selection.selectedLine?.moves[0]).toBe('e6d6')
  })

  it("falls back to the engine's lines when no human candidate holds", async () => {
    const policy = stubPolicy({ e6f7: 0.6, e6f6: 0.3, e6d7: 0.1 })
    const { getBestMove } = useMoveSelector(createStubEngine([]), HUMAN_ONLY, policy)

    const selection = await getBestMove(FEN, [], FEN, OPTIONS)

    expect(['e6e5', 'e6d5']).toContain(selection.bestmove)
  })

  it('never consults the human model with the engine-led tuning', async () => {
    const policy = stubPolicy({ e6d6: 1 })
    const { getBestMove } = useMoveSelector(createStubEngine([]), ENGINE_LED_TUNING, policy)

    const selection = await getBestMove(FEN, [], FEN, OPTIONS)

    expect(policy.calls).toBe(0)
    expect(['e6e5', 'e6d5']).toContain(selection.bestmove)
  })

  it('plays from the human candidates with the shipped tuning', async () => {
    const policy = stubPolicy({ e6d6: 0.9, e6e5: 0.1 })
    const { getBestMove } = useMoveSelector(createStubEngine([]), PRODUCTION_TUNING, policy)

    const selection = await getBestMove(FEN, [], FEN, OPTIONS)

    expect(policy.calls).toBe(1)
    expect(selection.bestmove).toBe('e6d6')
  })

  it("selects from the engine's lines while the model is still loading", async () => {
    const policy = { ...stubPolicy({ e6d6: 1 }), isReady: () => false }
    const { getBestMove } = useMoveSelector(createStubEngine([]), PRODUCTION_TUNING, policy)

    const selection = await getBestMove(FEN, [], FEN, OPTIONS)

    expect(policy.calls).toBe(0)
    expect(['e6e5', 'e6d5']).toContain(selection.bestmove)
  })
})
