# Human benchmark

Scores each move selector in `SELECTOR_ABLATIONS` (`src/composables/useMoveSelector.ts`)
against a person's judgment of what a good opponent plays. Where the engine playout measures
how well a selector _defends_, this measures whether it plays the move a human would want to
face.

## The positions

`frontend/human-benchmark.txt`, one position per line, the computer to move:

```text
8/4k3/3p4/6K1/3PP3/8/8/8 b - - 3 2 Ke6, Kf7     either move is fine
8/7p/5p2/P2k4/5P2/8/4K2P/8 b - - 0 4 !Ke4       anything but Ke4 is fine
```

A FEN (all six fields), then SAN moves separated by commas. Prefix moves with `!` to accept
everything _except_ them, but don't mix the two forms on one line. Blank lines and lines
starting with `#` are skipped. A move that isn't legal fails the run up front and names the
line.

## Running it

```sh
vp run measure-human-benchmark                       # every selector, 10 runs (~15 min)
vp run measure-human-benchmark --runs 3 --selectors maia-hybrid,stockfish
vp run measure-human-benchmark --file my-positions.txt
```

The `maia-*` selectors need the model (`node scripts/fetch-maia-model.mjs`). Tablebase answers
are cached in `.tablebase-cache/`, shared with the engine playout.

## How it scores

Each selector is asked about each position the way the board asks during a rated attempt:
same temperature (`selectionTemperature(fen, true)`), with the tablebase consulted up to
8 pieces. The selector reports the sampling distribution it drew its move from
(`MoveSelectionResult.moveProbabilities`). A run's **accuracy** for a position is the summed
probability of the accepted moves, so the selector's dice are read off rather than rolled.
If it plays Ke6 82%, Kf7 5% and Kd7 13% where Ke6 and Kf7 are accepted, that run scores 0.87.

What still varies between runs is the engine: it searches by time, so its lines (and with
them the candidates, the gate and the Trickster's probes) differ from run to run. That is
why each position is asked several times (`--runs`).

The engine's hash carries over between searches, so whichever selector asks second about a
position gets a warmer search. The order rotates every run to spread that out evenly.

## Reading the report

- **Ranking**: mean accuracy over positions (each position weighs the same) ± its standard
  error across positions. With a handful of positions that error is large, so two selectors
  a few points apart are not meaningfully different.
- **run-to-run sd**: a position's accuracy, as its standard deviation across runs, averaged
  over positions and for the worst position. High means the selector's choice there depends
  on how the engine search happened to go.
- **Per position**: mean ± run-to-run sd for each selector, in ranking order.
- **Likeliest wrong move**: for positions below 95%, the rejected move each selector leaned
  to most.

The numbers are only as good as the judgments in the file. One opinionated position moves a
selector's mean by 100%/n, so read it with the table rather than from the ranking alone.
