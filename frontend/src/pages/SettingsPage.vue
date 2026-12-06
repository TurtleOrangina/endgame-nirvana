<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useUserProfileStore } from '@/stores/userProfile'
import { useExercisesStore } from '@/stores/exercises'
import { useAuthStore } from '@/stores/auth'
import { useSyncStore } from '@/stores/sync'
import { useLichessAuth } from '@/composables/useLichessAuth'
import { maxEngineThreads } from '@/composables/useStockfishEngine'
import { useLocale } from '@/composables/useLocale'
import { useDebugSettings } from '@/composables/useDebugSettings'
import { isValidEmail } from '@/utils/email'
import DeleteAccountModal from '@/components/DeleteAccountModal.vue'
import GoogleSignInButton from '@/components/GoogleSignInButton.vue'
import AppearanceSwatchGrid from '@/components/AppearanceSwatchGrid.vue'
import type { AuthActionResult } from '@/stores/auth'
import type { DifficultyPreference, Language, ThemeMode } from '@/types'

const userProfileStore = useUserProfileStore()
const { profile } = storeToRefs(userProfileStore)
const exercisesStore = useExercisesStore()
const { difficultyPuzzleCounts } = storeToRefs(exercisesStore)
const authStore = useAuthStore()
const syncStore = useSyncStore()
const lichessAuth = useLichessAuth()
const { t } = useLocale()
const { showSelectorAblations } = useDebugSettings()

// Signing in has to be reachable here, not just in SetupModal's wizard: that modal
// only opens when there is no local profile at all, so a device that has a profile
// but lost its session (see authStore.sessionExpired) could otherwise only get back
// in by going through a password reset email. Defaults to signing in for exactly
// that device, and to account creation for someone who has never had one.
const accountMode = ref<'new' | 'signin'>(authStore.sessionExpired ? 'signin' : 'new')

function selectAccountMode(mode: 'new' | 'signin'): void {
  accountMode.value = mode
  accountError.value = null
  accountEmailError.value = null
}

// Prefilled for a device whose session was revoked: it already knows which account
// it fell out of, and re-signing in is the fix.
const accountEmail = ref(authStore.lastSignedInEmail ?? '')
const accountPassword = ref('')
const accountSubmitting = ref(false)
const accountError = ref<string | null>(null)
const accountEmailError = ref<string | null>(null)
const confirmationRetrySubmitting = ref(false)
const confirmationRetryError = ref<string | null>(null)
const resetEmailSentTo = ref<string | null>(null)
const isSendingResetEmail = ref(false)

// Why this device isn't syncing: never had an account, couldn't finish creating one,
// or had one and got signed out of it (see authStore.sessionExpired).
const notSyncingNotice = computed(() => {
  if (authStore.sessionExpired) return t((s) => s.profile.sessionExpiredNotice)
  if (authStore.pendingRegistration) return t((s) => s.profile.accountNotCreatedNotice)
  return t((s) => s.profile.localOnlyNotice)
})

// A half-finished registration is its own flow (retry with the stored email), so it
// keeps the mode tabs hidden and outranks the selected mode.
const isSignInMode = computed(
  () => accountMode.value === 'signin' && !authStore.pendingRegistration,
)

const accountFormTitle = computed(() =>
  isSignInMode.value ? t((s) => s.profile.signInTitle) : t((s) => s.profile.createAccountTitle),
)

const accountSubmitLabel = computed(() => {
  if (isSignInMode.value) {
    return accountSubmitting.value ? t((s) => s.profile.signingIn) : t((s) => s.profile.signIn)
  }
  if (authStore.pendingRegistration) {
    return accountSubmitting.value ? t((s) => s.profile.retrying) : t((s) => s.profile.retry)
  }
  return accountSubmitting.value
    ? t((s) => s.profile.creatingAccount)
    : t((s) => s.profile.createAccount)
})

// Signing in is also what repairs an expired session: the SIGNED_IN listener runs
// pullRemoteState, which first flushes everything this device queued while its
// session was gone and then applies the cloud profile.
async function submitAccountForm(): Promise<AuthActionResult> {
  if (isSignInMode.value) {
    return authStore.signIn(accountEmail.value.trim(), accountPassword.value)
  }
  if (authStore.pendingRegistration) {
    return authStore.retryPendingRegistration(accountPassword.value)
  }
  return authStore.signUp(
    accountEmail.value,
    accountPassword.value,
    profile.value?.username ?? '',
    profile.value?.endgameElo ?? 1400,
  )
}

async function onAccountSubmit(): Promise<void> {
  accountError.value = null
  accountEmailError.value = null

  if (!authStore.pendingRegistration && !isValidEmail(accountEmail.value.trim())) {
    accountEmailError.value = t((s) => s.common.enterValidEmail)
    return
  }

  accountSubmitting.value = true
  const result = await submitAccountForm()
  accountSubmitting.value = false

  if (result.emailAlreadyRegistered) {
    // The account exists, so switch them to the flow that can actually use it
    // rather than leaving them to work it out from an error message.
    selectAccountMode('signin')
    accountError.value = t((s) => s.profile.emailAlreadyRegistered)
  } else if (result.invalidCredentials) {
    accountError.value = t((s) => s.setup.errorInvalidCredentials)
  } else if (result.error) {
    accountError.value = result.error
  } else {
    accountPassword.value = ''
  }
}

const googleError = ref<string | null>(null)

async function onContinueWithGoogle(): Promise<void> {
  googleError.value = null
  accountError.value = null
  const result = await authStore.signInWithGoogle()
  // Only reached when the redirect never happened — otherwise the page is gone.
  if (result.error) googleError.value = result.error
}

async function onForgotPassword(): Promise<void> {
  accountError.value = null
  accountEmailError.value = null
  const targetEmail = (authStore.pendingRegistration?.email ?? accountEmail.value).trim()
  if (!isValidEmail(targetEmail)) {
    accountEmailError.value = t((s) => s.common.enterValidEmail)
    return
  }
  isSendingResetEmail.value = true
  const result = await authStore.requestPasswordReset(targetEmail)
  isSendingResetEmail.value = false
  if (result.error) {
    accountError.value = result.error
    return
  }
  resetEmailSentTo.value = targetEmail
}

function onSignOut(): void {
  void authStore.signOut()
}

const showDeleteAccountModal = ref(false)

function onDeleteAccountClick(): void {
  if (authStore.isSignedIn) {
    showDeleteAccountModal.value = true
  } else {
    void authStore.deleteAccount()
  }
}

function onConfirmDeleteAccount(): void {
  showDeleteAccountModal.value = false
  void authStore.deleteAccount()
}

async function onRetryLoginAfterConfirmation(): Promise<void> {
  confirmationRetryError.value = null
  confirmationRetrySubmitting.value = true
  const result = await authStore.retryLoginAfterConfirmation()
  confirmationRetrySubmitting.value = false
  if (result.error) confirmationRetryError.value = result.error
}

const unsyncedLabel = computed((): string | null => {
  if (syncStore.isSyncing) return t((s) => s.profile.syncing)
  if (syncStore.pendingCount === 1) return t((s) => s.profile.unsyncedOne)
  if (syncStore.pendingCount > 1) {
    return t((s) => s.profile.unsyncedMany, { count: syncStore.pendingCount })
  }
  return null
})

const difficultyPreferenceOptions = computed(
  (): { value: DifficultyPreference; label: string }[] => [
    { value: 'around', label: t((s) => s.profile.difficultyAround) },
    { value: 'aroundAndAbove', label: t((s) => s.profile.difficultyAroundAndAbove) },
    { value: 'aroundAndBelow', label: t((s) => s.profile.difficultyAroundAndBelow) },
    { value: 'all', label: t((s) => s.profile.difficultyAll) },
  ],
)

function onDifficultyPreferenceChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as DifficultyPreference
  userProfileStore.setDifficultyPreference(value)
  exercisesStore.onDifficultyPreferenceChanged()
}

const themeModeOptions = computed((): { value: ThemeMode; label: string }[] => [
  { value: 'dark', label: t((s) => s.profile.mode.dark) },
  { value: 'light', label: t((s) => s.profile.mode.light) },
  { value: 'system', label: t((s) => s.profile.mode.system) },
])

function onThemeModeChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as ThemeMode
  userProfileStore.setThemeMode(value)
}

// Each language is labelled with its own name, untranslated — the standard
// convention for language pickers.
const languageOptions: { value: Language; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
]

function onLanguageChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as Language
  userProfileStore.setLanguage(value)
}

const maxThreads = maxEngineThreads()

function onEngineThreadsChange(event: Event): void {
  userProfileStore.setEngineThreads(Number((event.target as HTMLInputElement).value))
}

const inactivePuzzlesDetail = computed((): string | null => {
  const { tooHard, tooEasy } = difficultyPuzzleCounts.value
  const parts: string[] = []
  if (tooHard > 0) parts.push(t((s) => s.profile.tooHardCount, { count: tooHard }))
  if (tooEasy > 0) parts.push(t((s) => s.profile.tooEasyCount, { count: tooEasy }))
  return parts.length > 0 ? parts.join(', ') : null
})

const accountStatusLabel = computed(() => {
  if (authStore.isSignedIn) return authStore.userEmail
  if (authStore.sessionExpired) {
    return t((s) => s.profile.sessionExpiredStatus, { email: authStore.lastSignedInEmail ?? '' })
  }
  return t((s) => s.profile.noAccount)
})

const deleteAccountLabel = computed(() =>
  authStore.isSignedIn ? t((s) => s.profile.deleteAccount) : t((s) => s.profile.deleteProgress),
)
</script>

<template>
  <div class="settings-page">
    <section v-if="authStore.isBackendConfigured && !authStore.isSignedIn" class="section">
      <template v-if="authStore.awaitingEmailConfirmation">
        <p class="local-only-notice">
          {{ t((s) => s.profile.confirmationIntro) }}
          <strong>{{ authStore.awaitingEmailConfirmation.email }}</strong
          >{{ t((s) => s.profile.confirmationOutro) }}
        </p>

        <p v-if="confirmationRetryError" class="error-message">{{ confirmationRetryError }}</p>

        <button
          type="button"
          class="btn-link-lichess"
          :disabled="confirmationRetrySubmitting"
          @click="onRetryLoginAfterConfirmation"
        >
          {{
            confirmationRetrySubmitting
              ? t((s) => s.profile.signingIn)
              : t((s) => s.profile.retrySignIn)
          }}
        </button>
      </template>

      <template v-else>
        <p class="local-only-notice">{{ notSyncingNotice }}</p>

        <div v-if="!authStore.pendingRegistration" class="mode-tabs">
          <button
            type="button"
            class="mode-tab"
            :class="{ active: accountMode === 'new' }"
            @click="selectAccountMode('new')"
          >
            {{ t((s) => s.profile.createAccountTab) }}
          </button>
          <button
            type="button"
            class="mode-tab"
            :class="{ active: accountMode === 'signin' }"
            @click="selectAccountMode('signin')"
          >
            {{ t((s) => s.profile.signInTab) }}
          </button>
        </div>

        <h2 class="section-title">{{ accountFormTitle }}</h2>

        <p v-if="authStore.sessionExpired && isSignInMode" class="section-desc">
          {{ t((s) => s.profile.sessionExpiredHint) }}
        </p>

        <p v-else-if="authStore.pendingRegistration" class="section-desc">
          {{ t((s) => s.profile.pendingIntro) }}
          <strong>{{ authStore.pendingRegistration.email }}</strong>
          {{ t((s) => s.profile.pendingOutro) }}
        </p>

        <form class="account-form" @submit.prevent="onAccountSubmit">
          <label v-if="!authStore.pendingRegistration" class="field">
            <span class="label-text">{{ t((s) => s.common.email) }}</span>
            <input
              v-model="accountEmail"
              type="email"
              class="input"
              :class="{ 'input-invalid': accountEmailError }"
              required
            />
          </label>
          <p v-if="accountEmailError" class="error-message">{{ accountEmailError }}</p>

          <label class="field">
            <span class="label-text">{{ t((s) => s.common.password) }}</span>
            <input v-model="accountPassword" type="password" class="input" minlength="6" required />
          </label>

          <p v-if="accountError" class="error-message">{{ accountError }}</p>

          <button type="submit" class="btn-link-lichess" :disabled="accountSubmitting">
            {{ accountSubmitLabel }}
          </button>
        </form>

        <div class="auth-divider">
          <span>{{ t((s) => s.common.or) }}</span>
        </div>
        <!-- Adopts this device's existing local profile (nickname, Elo, settings)
             into the new cloud account — see sync.ts's un-onboarded profile branch. -->
        <GoogleSignInButton :disabled="accountSubmitting" @click="onContinueWithGoogle" />
        <p v-if="googleError" class="error-message">{{ googleError }}</p>

        <p class="section-desc">
          <button
            type="button"
            class="btn-forgot-password"
            :disabled="isSendingResetEmail"
            @click="onForgotPassword"
          >
            {{ t((s) => s.common.forgotPassword) }}
          </button>
        </p>
        <p v-if="resetEmailSentTo" class="info-message">
          {{ t((s) => s.common.resetEmailSent, { email: resetEmailSentTo }) }}
        </p>
      </template>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t((s) => s.profile.puzzleDifficulty) }}</h2>
      <div class="ident-row ident-row-top">
        <span class="ident-label">{{ t((s) => s.profile.puzzleDifficultyLabel) }}</span>
        <div class="ident-select-group">
          <select
            v-if="profile"
            class="ident-select"
            :value="profile.difficultyPreference"
            @change="onDifficultyPreferenceChange"
          >
            <option
              v-for="option in difficultyPreferenceOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
          <p class="ident-hint">
            {{ t((s) => s.profile.activePuzzleCount, { count: difficultyPuzzleCounts.active }) }}
            <template v-if="inactivePuzzlesDetail">
              — {{ t((s) => s.profile.inactiveDetail, { detail: inactivePuzzlesDetail }) }}
            </template>
          </p>
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t((s) => s.profile.mode.title) }}</h2>

      <div class="ident-row">
        <span class="ident-label">{{ t((s) => s.profile.colorSchemeTitle) }}</span>
        <select
          v-if="profile"
          class="ident-select"
          :value="profile.themeMode"
          @change="onThemeModeChange"
        >
          <option v-for="option in themeModeOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>

      <div class="ident-row">
        <span class="ident-label">{{ t((s) => s.profile.language.title) }}</span>
        <select
          v-if="profile"
          class="ident-select"
          :value="profile.language"
          @change="onLanguageChange"
        >
          <option v-for="option in languageOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>

      <div v-if="profile" class="ident-row ident-row-top ident-row-appearance">
        <span class="ident-label">{{ t((s) => s.profile.appearance.boardTitle) }}</span>
        <AppearanceSwatchGrid kind="board" class="ident-swatches" />
      </div>

      <div v-if="profile" class="ident-row ident-row-top ident-row-appearance">
        <span class="ident-label">{{ t((s) => s.profile.appearance.pieceSetTitle) }}</span>
        <AppearanceSwatchGrid kind="pieces" class="ident-swatches" />
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t((s) => s.profile.engine.title) }}</h2>

      <div class="ident-row ident-row-top">
        <span class="ident-label">{{ t((s) => s.profile.engine.threadsLabel) }}</span>
        <div class="ident-select-group">
          <div v-if="profile" class="threads-slider-row">
            <input
              type="range"
              class="threads-slider"
              min="1"
              :max="maxThreads"
              step="1"
              :value="Math.min(profile.engineThreads, maxThreads)"
              @input="onEngineThreadsChange"
            />
            <span class="threads-value">{{ Math.min(profile.engineThreads, maxThreads) }}</span>
          </div>
          <p class="ident-hint">{{ t((s) => s.profile.engine.threadsHint) }}</p>
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t((s) => s.profile.accountTitle) }}</h2>

      <div class="ident-row ident-row-stacked">
        <span class="ident-label">{{ t((s) => s.profile.lichessTitle) }}</span>
        <div class="ident-stack">
          <span :class="lichessAuth.isLinked.value ? 'status-positive' : 'status-warning'">
            <template v-if="lichessAuth.isLinked.value">
              {{ t((s) => s.profile.linkedAs) }} {{ lichessAuth.lichessUsername.value }}
            </template>
            <template v-else>{{ t((s) => s.profile.lichessNotLinked) }}</template>
          </span>
          <div class="ident-actions">
            <button
              v-if="lichessAuth.isLinked.value"
              class="btn-danger-outline"
              @click="lichessAuth.unlinkAccount()"
            >
              {{ t((s) => s.profile.unlinkLichessAccount) }}
            </button>
            <button v-else class="btn-success-outline" @click="lichessAuth.startLinkFlow()">
              {{ t((s) => s.profile.linkLichessAccount) }}
            </button>
          </div>
        </div>
      </div>

      <div class="ident-row ident-row-stacked">
        <span class="ident-label">{{ t((s) => s.profile.endgameNirvanaAccountLabel) }}</span>
        <div class="ident-stack">
          <span :class="authStore.isSignedIn ? 'status-positive' : 'status-warning'">
            {{ accountStatusLabel }}
          </span>
          <span
            v-if="authStore.isSignedIn && !authStore.hasPasswordIdentity"
            class="ident-provider"
          >
            {{ t((s) => s.profile.signedInWithGoogle) }}
          </span>
          <div class="ident-actions">
            <button v-if="authStore.isSignedIn" class="btn-danger-outline" @click="onSignOut">
              {{ t((s) => s.profile.logOut) }}
            </button>
            <button class="btn-danger-solid" @click="onDeleteAccountClick">
              {{ deleteAccountLabel }}
            </button>
          </div>
        </div>
      </div>
      <p v-if="syncStore.lastSyncError" class="ident-hint error-message">
        {{ t((s) => s.profile.syncError, { error: syncStore.lastSyncError }) }}
      </p>
      <p v-else-if="unsyncedLabel" class="ident-hint">{{ unsyncedLabel }}</p>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t((s) => s.profile.debugging.title) }}</h2>
      <label class="debug-checkbox">
        <input v-model="showSelectorAblations" type="checkbox" />
        {{ t((s) => s.profile.debugging.showSelectorAblations) }}
      </label>
      <p class="ident-hint">{{ t((s) => s.profile.debugging.showSelectorAblationsHint) }}</p>
    </section>

    <footer class="legal-footer">
      <a href="/impressum">Impressum</a>
      <span aria-hidden="true">·</span>
      <a href="/datenschutz">Datenschutz</a>
    </footer>

    <DeleteAccountModal
      v-if="showDeleteAccountModal"
      @confirm="onConfirmDeleteAccount"
      @cancel="showDeleteAccountModal = false"
    />
  </div>
</template>

<style scoped>
.debug-checkbox {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.875rem;
  cursor: pointer;
}

.debug-checkbox input {
  accent-color: var(--accent);
}

.settings-page {
  width: 100%;
  max-width: var(--page-content-width, 720px);
  display: flex;
  flex-direction: column;
  gap: 2rem;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
}

.section-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--fg);
}

.section-desc {
  margin: 0;
  font-size: 0.875rem;
  color: var(--muted);
}

/* Ident-value settings rows */
.ident-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.ident-label {
  width: 190px;
  flex-shrink: 0;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--fg);
}

.ident-row-stacked {
  align-items: flex-start;
}

.ident-row-top {
  align-items: flex-start;
}

.ident-row-top .ident-label {
  padding-top: 0.45rem;
}

.ident-stack {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.ident-actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.status-positive {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--color-solved);
}

.status-warning {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--color-warning-fg);
}

.ident-select {
  padding: 0.45rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font-size: 0.875rem;
  cursor: pointer;
}

.ident-select-group {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.threads-slider-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.threads-slider {
  width: 180px;
  accent-color: var(--accent);
  cursor: pointer;
}

.threads-value {
  min-width: 1.5rem;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--fg);
  text-align: right;
}

.ident-hint {
  margin: 0;
  font-size: 0.8rem;
  font-style: italic;
  color: var(--muted);
}

/* Board / piece-set pickers */
.ident-swatches {
  flex: 1;
  min-width: 0;
}

/* Too narrow for four swatches beside the label (190px label + 4×72px swatches
   + gaps + section padding): drop the grid onto its own full-width line instead
   of letting it collapse into a single very tall column. */
@media (max-width: 588px) {
  .ident-row-appearance {
    gap: 0.35rem;
  }

  .ident-row-appearance .ident-label {
    width: 100%;
    padding-top: 0;
  }
}

.btn-success-outline {
  padding: 0.3rem 0.7rem;
  border: 1px solid var(--btn-success-border);
  border-radius: 6px;
  background: transparent;
  color: var(--btn-success-border);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.1s;
}

.btn-success-outline:hover {
  background: var(--btn-success-hover-bg);
}

.btn-link-lichess {
  padding: 0.45rem 1rem;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: transparent;
  color: var(--accent);
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.1s;
  align-self: flex-start;
}

.btn-link-lichess:hover {
  background: rgba(220, 162, 0, 0.08);
}

.btn-danger-outline {
  padding: 0.3rem 0.7rem;
  border: 1px solid var(--btn-danger-border);
  border-radius: 6px;
  background: transparent;
  color: var(--btn-danger-fg);
  font-size: 0.8rem;
  cursor: pointer;
  transition: background 0.1s;
}

.btn-danger-outline:hover {
  background: var(--btn-danger-hover-bg);
}

.btn-danger-solid {
  padding: 0.3rem 0.7rem;
  border: 1px solid var(--btn-danger-fg);
  border-radius: 6px;
  background: var(--btn-danger-fg);
  color: #fff;
  font-size: 0.8rem;
  cursor: pointer;
  transition: opacity 0.1s;
}

.btn-danger-solid:hover {
  opacity: 0.85;
}

/* Account section */
.local-only-notice {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--color-warning-border);
  border-radius: 6px;
  background: var(--color-warning-bg);
  color: var(--color-warning-fg);
  font-size: 0.875rem;
}

.ident-provider {
  color: var(--muted);
  font-size: 0.85rem;
}

/* Matches SetupModal's create-account/sign-in tabs, so the two places that offer
   the same choice look the same. */
.mode-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.9rem;
  margin: 1.25rem 0 0;
  border-bottom: 1px solid var(--border);
}

.mode-tab {
  padding: 0.5rem 0.1rem;
  margin-bottom: -1px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 0.15s,
    border-color 0.15s;
}

.mode-tab:hover {
  color: var(--fg);
}

.mode-tab.active {
  color: var(--accent);
  border-color: var(--accent);
}

.auth-divider {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin: 0.9rem 0;
  color: var(--muted);
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.auth-divider::before,
.auth-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
}

.account-form {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  max-width: 320px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.label-text {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--fg);
}

.input {
  padding: 0.45rem 0.65rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font-size: 0.9rem;
  outline: none;
  transition: border-color 0.15s;
}

.input:focus {
  border-color: var(--accent);
}

.input-invalid {
  border-color: var(--btn-danger-border);
}

.error-message {
  color: var(--btn-danger-fg);
}

.legal-footer {
  display: flex;
  justify-content: center;
  gap: 0.5rem;
  padding-top: 1rem;
  font-size: 0.8rem;
  color: var(--muted);
}

.legal-footer a {
  color: var(--muted);
  text-decoration: none;
}

.legal-footer a:hover {
  color: var(--accent);
}

.btn-forgot-password {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 0.8rem;
  text-decoration: underline;
  cursor: pointer;
}

.btn-forgot-password:hover:not(:disabled) {
  color: var(--fg);
}

.btn-forgot-password:disabled {
  opacity: 0.4;
  cursor: default;
}

.info-message {
  margin: 0;
  color: var(--fg);
  font-size: 0.85rem;
  line-height: 1.4;
}

.btn-link-lichess:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
