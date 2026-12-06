import type { EngineLine } from '@/types'
import type { StockfishEngine } from '@/composables/useStockfishEngine'
import { useLichessTablebase } from '@/composables/useLichessTablebase'
import {
  SELECTOR_ABLATIONS,
  useMoveSelector,
  type SelectorAblation,
} from '@/composables/useMoveSelector'
import type { HumanMovePolicy } from '@/utils/humanMovePolicy'
import type { PlayerColor } from '@/types'
import { MIN_TEMPERATURE } from '@/utils/weightedSample'

// The move each selection would play, by selection; absent while it is still being asked,
// null when it found none
export type SelectorAblationMoves = Partial<Record<SelectorAblation, string | null>>

// Ordered so the arrows most worth comparing appear first
const ABLATION_ORDER: SelectorAblation[] = [
  'maia-full',
  'maia-hybrid-alt',
  'maia-hybrid',
  'stockfish',
  'maia-no-trickster',
  'maia-no-delayer',
  'maia-pure',
]

function macrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * An engine that answers every search it has already run in this pass from memory. The
 * ablations differ only in how they weigh what the engine tells them: they start from the
 * same MultiPV search, their human candidates get the same `searchmoves` search, and they
 * probe many of the same lines. Sharing those searches costs the whole set little more than
 * the slowest single selection.
 *
 * Once the pass is abandoned it answers everything with nothing, without touching the real
 * engine: a search it started would abort whatever the board started next.
 */
function createSearchSharingEngine(engine: StockfishEngine, isAbandoned: () => boolean) {
  const searches = new Map<string, Promise<EngineLine[]>>()

  async function shared(key: string, search: () => Promise<EngineLine[]>): Promise<EngineLine[]> {
    if (isAbandoned()) return []
    const earlier = searches.get(key)
    if (earlier) {
      // An answer that is already there would otherwise come back within the same few
      // microtasks, ahead of the tablebase answer the selection only uses when it has
      // arrived first — which a real search always gives it time to do
      await macrotask()
      return earlier
    }
    const pending = search()
    searches.set(key, pending)
    return pending
  }

  const sharingEngine: StockfishEngine = {
    ...engine,
    getBestMoves: (fen, moves = [], thinkingTimeMs, multipv, searchMoves = []) =>
      shared(JSON.stringify(['best', fen, moves, thinkingTimeMs, multipv, searchMoves]), () =>
        engine.getBestMoves(fen, moves, thinkingTimeMs, multipv, searchMoves),
      ),
    // The capture probe stops its search once the running evaluation settles it, which
    // resolves the search with no lines; the last progress update is what it then reads,
    // so that is what a later caller is answered with
    getAnalysis: (fen, lines, thinkingTimeMs, moves = [], onProgress) =>
      shared(JSON.stringify(['analysis', fen, lines, thinkingTimeMs, moves]), async () => {
        let latestLines: EngineLine[] = []
        const finalLines = await engine.getAnalysis(fen, lines, thinkingTimeMs, moves, (update) => {
          latestLines = update
          onProgress?.(update)
        })
        return finalLines.length > 0 ? finalLines : latestLines
      }),
    stopAnalysis: () => {
      if (!isAbandoned()) engine.stopAnalysis()
    },
  }
  return sharingEngine
}

function sideNotToMove(fen: string): PlayerColor {
  return fen.split(' ')[1] === 'w' ? 'black' : 'white'
}

export interface AblationRequest {
  startFen: string
  moves: string[]
  currentFen: string
  queryTablebase: boolean
  ablations: SelectorAblation[]
  isAbandoned: () => boolean
  // Called as each selection finishes; null when it found no move
  onSelection: (ablation: SelectorAblation, uci: string | null) => void
}

/**
 * Asks each requested selection which move it would play for the side to move, at minimum
 * temperature like the engine-playout measurement, so every arrow shows that selection's
 * own top choice rather than one roll of its dice.
 */
export function useSelectorAblations(engine: StockfishEngine, humanPolicy: HumanMovePolicy) {
  const tablebase = useLichessTablebase()

  async function selectWithAblations(request: AblationRequest): Promise<void> {
    const sharingEngine = createSearchSharingEngine(engine, request.isAbandoned)
    // Awaited up front so every selection sees the same answer: each only uses the
    // tablebase if it arrived before the engine search, which with shared searches would
    // otherwise depend on which selection happened to run first
    if (request.queryTablebase) {
      await tablebase.queryOutcomeRetaining(request.currentFen).catch(() => null)
    }
    const humanProbabilities = humanPolicy.isReady()
      ? humanPolicy.getMoveProbabilities(request.currentFen).catch(() => null)
      : null
    const sharedHumanPolicy: HumanMovePolicy = {
      isReady: () => humanProbabilities !== null,
      getMoveProbabilities: async (fen) => {
        const probabilities = fen === request.currentFen ? await humanProbabilities : null
        if (!probabilities) throw new Error('Maia-3 gave no answer for this position')
        return probabilities
      },
    }

    for (const ablation of ABLATION_ORDER) {
      if (!request.ablations.includes(ablation) || request.isAbandoned()) continue
      const selector = useMoveSelector(
        sharingEngine,
        SELECTOR_ABLATIONS[ablation],
        sharedHumanPolicy,
      )
      console.log(`Selector ablation ${ablation}:`)
      const selection = await selector.getBestMove(
        request.startFen,
        request.moves,
        request.currentFen,
        {
          temperature: MIN_TEMPERATURE,
          isPremove: false,
          playerColor: sideNotToMove(request.currentFen),
          queryTablebase: request.queryTablebase,
          shouldAbort: request.isAbandoned,
        },
      )
      if (request.isAbandoned()) return
      request.onSelection(ablation, selection.bestmove)
    }
  }

  return { selectWithAblations }
}
