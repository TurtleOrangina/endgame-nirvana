import { describe, expect, it } from 'vite-plus/test'
import { isAutoWin, type AutoResolveContext } from '@/utils/autoResolve'

const blackPlayerContext: AutoResolveContext = {
  playerColor: 'black',
  initialFen: '8/8/8/8/1k6/1p6/1K6/8 b - - 0 1',
  userElo: 3000,
}

function isAutoWinForWinningBlack(fen: string): boolean {
  return isAutoWin(fen, 'win', -10000, null, 'win', blackPlayerContext)
}

describe('isAutoWin', () => {
  it('auto-solves a bare king against a queen it cannot reach', () => {
    expect(isAutoWinForWinningBlack('8/8/8/8/1k6/1p6/7K/q7 w - - 0 5')).toBe(true)
  })

  it('holds back while the bare king can capture the only major piece', () => {
    expect(isAutoWinForWinningBlack('8/8/8/8/1k6/1p6/1K6/q7 w - - 0 5')).toBe(false)
  })

  it('still auto-solves when a capture would leave another major piece behind', () => {
    expect(isAutoWinForWinningBlack('8/8/8/8/1k6/1p6/1K6/q6r w - - 0 5')).toBe(true)
  })
})
