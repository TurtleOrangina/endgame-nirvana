import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref } from 'vue'
import {
  ENGINE_LED_TUNING,
  useMoveSelector,
  type SelectorTuning,
} from '@/composables/useMoveSelector'
import type { StockfishEngine } from '@/composables/useStockfishEngine'
import type { HumanMovePolicy } from '@/utils/humanMovePolicy'
import { MIN_TEMPERATURE } from '@/utils/weightedSample'
import type { EngineLine } from '@/types'

// Black's rook against the queen: lost whatever Black plays. Each test uses its own FEN, since
// tablebase answers are cached by position for the whole module.
const FEN_WITH_DTM = '8/8/8/4k3/8/8/7r/3QK3 b - - 0 1'
const FEN_DTZ_ONLY = '8/8/8/4k3/8/8/7r/3Q1K2 b - - 0 1'
const FEN_OFFLINE = '8/8/8/4k3/8/8/7r/2Q1K3 b - - 0 1'
const FEN_ALT_WITH_DTM = '8/8/8/4k3/8/8/7r/1Q2K3 b - - 0 1'
const FEN_ALT_LONGEST_PROPOSED = '8/8/8/4k3/8/8/7r/Q3K3 b - - 0 1'
const FEN_ALT_DTZ_ONLY = '8/8/8/4k3/8/8/7r/3QK2B b - - 0 1'

// The longest defense is h2h4, and Maia would rather play the quick h2d2
const DEFENSES = [
  { uci: 'h2h4', san: 'Rh4', dtz: 51, dtm: 61 },
  { uci: 'h2g2', san: 'Rg2', dtz: 31, dtm: 45 },
  { uci: 'h2d2', san: 'Rd2', dtz: 1, dtm: 15 },
]
const HUMAN_PROBABILITIES = { h2d2: 0.97, h2g2: 0.03 }

function tablebasePayload(withDtm: boolean): string {
  return JSON.stringify({
    category: 'loss',
    moves: DEFENSES.map((move) => ({
      ...move,
      dtm: withDtm ? move.dtm : null,
      category: 'win',
      zeroing: false,
      conversion: false,
      checkmate: false,
      stalemate: false,
      insufficient_material: false,
      precise_dtz: null,
      dtw: null,
      dtc: null,
    })),
  })
}

function createStubEngine(): StockfishEngine {
  const lines: EngineLine[] = DEFENSES.map((move, index) => ({
    moves: [move.uci],
    scoreCP: null,
    scoreMate: -Math.ceil(move.dtm / 2),
    depth: 30,
    multipvIndex: index + 1,
  }))
  return {
    isReady: ref(true),
    isThinking: ref(false),
    downloadProgress: ref(null),
    // Resolves on a later macrotask, so a tablebase answer has landed by then
    getBestMoves: () => new Promise((resolve) => setTimeout(() => resolve(lines), 10)),
    getAnalysis: () => Promise.resolve([]),
    stopAnalysis: () => {},
    setThreadCount: () => {},
  }
}

function createHumanPolicy(probabilities: Record<string, number>): HumanMovePolicy {
  return {
    isReady: () => true,
    getMoveProbabilities: () => Promise.resolve(new Map(Object.entries(probabilities))),
  }
}

// The Trickster is off so the delayer and the human prior alone decide
const HYBRID: SelectorTuning = {
  ...ENGINE_LED_TUNING,
  candidateSource: 'human-policy',
  humanPriorExponent: 1,
  trickster: false,
  exactDistanceLosses: 'engine-candidates',
}

const HYBRID_ALT: SelectorTuning = {
  ...HYBRID,
  exactDistanceLosses: 'human-candidates-with-longest-defense',
}

async function selectMove(
  fen: string,
  tablebase: 'with-dtm' | 'dtz-only' | 'offline',
  tuning: SelectorTuning = HYBRID,
  humanProbabilities: Record<string, number> = HUMAN_PROBABILITIES,
) {
  vi.stubGlobal('fetch', () =>
    tablebase === 'offline'
      ? Promise.reject(new Error('offline'))
      : Promise.resolve(new Response(tablebasePayload(tablebase === 'with-dtm'), { status: 200 })),
  )
  const { getBestMove } = useMoveSelector(
    createStubEngine(),
    tuning,
    createHumanPolicy(humanProbabilities),
  )
  const selection = await getBestMove(fen, [], fen, {
    temperature: MIN_TEMPERATURE,
    isPremove: false,
    playerColor: 'white',
    queryTablebase: true,
  })
  return selection.bestmove
}

describe('move selector with exact tablebase distances', () => {
  let logged: string[]

  beforeEach(() => {
    logged = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const choseEngineLines = (): boolean =>
    logged.some((line) => line.includes('Exact tablebase distances available'))

  it('defends a lost position with DTM from the engine lines, finding the longest defense', async () => {
    expect(await selectMove(FEN_WITH_DTM, 'with-dtm')).toBe('h2h4')
    expect(choseEngineLines()).toBe(true)
  })

  it('lets the human model propose when the tablebase has no DTM', async () => {
    expect(['h2d2', 'h2g2']).toContain(await selectMove(FEN_DTZ_ONLY, 'dtz-only'))
    expect(choseEngineLines()).toBe(false)
  })

  it('lets the human model propose when the tablebase cannot be reached', async () => {
    expect(['h2d2', 'h2g2']).toContain(await selectMove(FEN_OFFLINE, 'offline'))
    expect(choseEngineLines()).toBe(false)
  })

  describe('keeping the human candidates and adding the longest defense', () => {
    const addedLongestDefense = (): boolean =>
      logged.some((line) => line.includes('adding the longest defense'))

    it('adds the longest defense when every human candidate resolves sooner', async () => {
      expect(await selectMove(FEN_ALT_WITH_DTM, 'with-dtm', HYBRID_ALT)).toBe('h2h4')
      expect(addedLongestDefense()).toBe(true)
      expect(choseEngineLines()).toBe(false)
    })

    it('adds nothing when the human model already proposes the longest defense', async () => {
      await selectMove(FEN_ALT_LONGEST_PROPOSED, 'with-dtm', HYBRID_ALT, {
        h2d2: 0.8,
        h2h4: 0.2,
      })
      expect(addedLongestDefense()).toBe(false)
    })

    it('adds nothing when the tablebase has no DTM', async () => {
      expect(['h2d2', 'h2g2']).toContain(await selectMove(FEN_ALT_DTZ_ONLY, 'dtz-only', HYBRID_ALT))
      expect(addedLongestDefense()).toBe(false)
    })
  })
})
