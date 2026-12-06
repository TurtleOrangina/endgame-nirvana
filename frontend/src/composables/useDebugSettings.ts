import { ref, watch } from 'vue'

// Developer-facing switches. Device-local on purpose: they are not preferences worth
// syncing to the profile, and a debugging aid should not follow its user to every device.
const SHOW_SELECTOR_ABLATIONS_KEY = 'debugShowSelectorAblations'

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    if (value) localStorage.setItem(key, 'true')
    else localStorage.removeItem(key)
  } catch {
    // Storage unavailable — the switch still holds for this session
  }
}

const showSelectorAblations = ref(readFlag(SHOW_SELECTOR_ABLATIONS_KEY))
watch(showSelectorAblations, (value) => writeFlag(SHOW_SELECTOR_ABLATIONS_KEY, value))

export function useDebugSettings() {
  return { showSelectorAblations }
}
