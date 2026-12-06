import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref } from 'vue'
import { SELECTOR_ABLATION_NAMES, type SelectorAblation } from '@/composables/useMoveSelector'
import { useSelectorAblations } from '@/composables/useSelectorAblations'
import type { StockfishEngine } from '@/composables/useStockfishEngine'
import type { HumanMovePolicy } from '@/utils/humanMovePolicy'
import type { EngineLine } from '@/types'

// K+P vs K with the defender (Black) to move: a draw, with scores stubbed below
const FEN = '8/8/4k3/8/8/4K3/4P3/8 b - - 0 1'
const ENGINE_SCORES: Record<string, number> = { e6e5: 0, e6d5: 0, e6f7: -900 }
const RESTRICTED_SCORES: Record<string, number> = { e6d6: 0, e6f6: -900 }

function line(uci: string, scoreCP: number, multipvIndex: number): EngineLine {
  return { moves: [uci], scoreCP, scoreMate: null, depth: 20, multipvIndex }
}

function createCountingEngine(searchKeys: string[]): StockfishEngine {
  return {
    isReady: ref(true),
    isThinking: ref(false),
    downloadProgress: ref(null),
    getBestMoves: (fen, moves = [], thinkingTimeMs, multipv, searchMoves = []) => {
      searchKeys.push(JSON.stringify([fen, moves, thinkingTimeMs, multipv, searchMoves]))
      if (searchMoves.length > 0) {
        return Promise.resolve(
          searchMoves.map((uci, i) => line(uci, RESTRICTED_SCORES[uci] ?? 0, i + 1)),
        )
      }
      return Promise.resolve(
        Object.entries(ENGINE_SCORES).map(([uci, score], i) => line(uci, score, i + 1)),
      )
    },
    getAnalysis: () => Promise.resolve([]),
    stopAnalysis: () => {},
    setThreadCount: () => {},
  }
}

const humanPolicy: HumanMovePolicy = {
  isReady: () => true,
  getMoveProbabilities: () =>
    Promise.resolve(
      new Map([
        ['e6d6', 0.7],
        ['e6e5', 0.3],
      ]),
    ),
}

describe('selector ablations', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('asks every selection for a move, running each distinct search only once', async () => {
    const searchKeys: string[] = []
    const selections = new Map<SelectorAblation, string | null>()
    const { selectWithAblations } = useSelectorAblations(
      createCountingEngine(searchKeys),
      humanPolicy,
    )

    await selectWithAblations({
      startFen: FEN,
      moves: [],
      currentFen: FEN,
      queryTablebase: false,
      ablations: SELECTOR_ABLATION_NAMES,
      isAbandoned: () => false,
      onSelection: (ablation, uci) => selections.set(ablation, uci),
    })

    expect([...selections.keys()].sort()).toEqual([...SELECTOR_ABLATION_NAMES].sort())
    expect(selections.get('stockfish')).toMatch(/^e6(e5|d5)$/)
    expect(selections.get('maia-pure')).toBe('e6d6')
    expect(new Set(searchKeys).size).toBe(searchKeys.length)
  })

  it('only asks the selections that are switched on', async () => {
    const selections: SelectorAblation[] = []
    const { selectWithAblations } = useSelectorAblations(createCountingEngine([]), humanPolicy)

    await selectWithAblations({
      startFen: FEN,
      moves: [],
      currentFen: FEN,
      queryTablebase: false,
      ablations: ['maia-pure'],
      isAbandoned: () => false,
      onSelection: (ablation) => selections.push(ablation),
    })

    expect(selections).toEqual(['maia-pure'])
  })

  it('leaves the engine alone once abandoned', async () => {
    const searchKeys: string[] = []
    const onSelection = vi.fn()
    const { selectWithAblations } = useSelectorAblations(
      createCountingEngine(searchKeys),
      humanPolicy,
    )

    await selectWithAblations({
      startFen: FEN,
      moves: [],
      currentFen: FEN,
      queryTablebase: false,
      ablations: SELECTOR_ABLATION_NAMES,
      isAbandoned: () => true,
      onSelection,
    })

    expect(searchKeys).toEqual([])
    expect(onSelection).not.toHaveBeenCalled()
  })
})
