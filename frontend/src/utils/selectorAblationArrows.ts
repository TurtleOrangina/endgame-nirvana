import type { SelectorAblation } from '@/composables/useMoveSelector'

// Arrow colours of the selections analysis mode can show side by side: six of the Okabe–Ito
// palette, designed to stay distinguishable from each other, colour vision deficiency
// included. Its yellow is left out, since it washes out on light squares and is close to the
// tablebase arrow's; its black, since it disappears on dark ones. A mid grey, the usual
// extension of the palette, covers the seventh.
export const SELECTOR_ABLATION_ARROW_COLORS: Record<SelectorAblation, string> = {
  'maia-hybrid': '#0072B2', // blue
  'maia-hybrid-alt': '#8C8C8C', // grey
  stockfish: '#E69F00', // orange
  'maia-full': '#D55E00', // vermillion
  'maia-no-trickster': '#56B4E9', // sky blue
  'maia-no-delayer': '#009E73', // bluish green
  'maia-pure': '#CC79A7', // reddish purple
}

export function selectorAblationBrush(ablation: SelectorAblation): string {
  return `ablation-${ablation}`
}
