<!-- Sign in with username and password; the backend issues an 8-hour bearer token. Residents need no account: the page sends them to the complaint form. -->
<template>
  <form class="login-form" @submit.prevent="submit">
    <h1 class="login-title" data-testid="login-heading">Sign in</h1>
    <p class="login-lead">For office staff and the super administrator.</p>
    <v-alert v-if="expired" type="info" color="primary" variant="tonal" density="compact" class="mb-4">Your session has ended. Please sign in again.</v-alert>
    <v-alert v-if="message" type="error" variant="tonal" density="compact" class="mb-4" role="alert" data-testid="login-error">{{ message }}</v-alert>
    <v-text-field v-model="username" class="login-field" label="Username" autocomplete="username" autofocus required hide-details data-testid="username" />
    <v-text-field v-model="password" class="login-field login-password" label="Password" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" required hide-details data-testid="password">
      <template #append-inner>
        <!-- .stop: the field would otherwise move keyboard focus to its input -->
        <button type="button" class="login-reveal" :aria-label="showPassword ? 'Hide password' : 'Show password'" :aria-pressed="showPassword" @click.stop="showPassword = !showPassword">
          <v-icon :icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline" />
        </button>
      </template>
    </v-text-field>
    <v-btn type="submit" class="login-submit" color="primary" variant="flat" size="large" block :disabled="!username || !password || busy" :loading="busy" data-testid="sign-in">Sign in</v-btn>
    <v-divider class="login-divider" />
    <p class="login-public">Reporting a problem? You don't need an account. <NuxtLink to="/complaints/new" class="login-link">Submit a complaint</NuxtLink></p>
    <p class="login-note">Accounts are created and reset by the super administrator.</p>
  </form>
</template>

<script setup lang="ts">
import { mdiEyeOffOutline, mdiEyeOutline } from '@mdi/js';

import { toApiError } from '~/utils/errors';

definePageMeta({ layout: 'auth', access: 'public', title: 'Sign in' });

const route = useRoute();
const auth = useAuthStore();
const config = useRuntimeConfig();
const username = ref('');
const password = ref('');
const showPassword = ref(false);
const busy = ref(false);
const message = ref<string | null>(null);
const expired = computed(() => route.query.reason === 'expired');

async function submit(): Promise<void> {
  showPassword.value = false;
  message.value = null;
  busy.value = true;
  try {
    await auth.login(username.value, password.value);
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : '/';
    await navigateTo(redirect, { replace: true });
  } catch (e) {
    const error = toApiError(e, config.public.apiBase as string);
    if (error.status === 401) message.value = 'Invalid username or password.';
    else if (error.status === 429) message.value = 'Too many failed sign-in attempts. Try again in 15 minutes.';
    else message.value = error.messages.join(' ');
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.login-form {
  width: 100%;
  max-width: 400px;
}

.login-title {
  margin: 0;
  font-size: 1.75rem;
  font-weight: 700;
  line-height: 1.25;
}

.login-lead {
  margin: 8px 0 24px;
  font-size: 1rem;
  line-height: 1.5;
}

.login-field {
  margin-bottom: 16px;
}

.login-field :deep(.v-label.v-field-label) {
  opacity: 0.8;
}

.login-field :deep(.v-label.v-field-label--floating) {
  --v-field-label-scale: 0.875em;
}

.login-password :deep(.v-field__append-inner) {
  align-items: center;
  padding-top: 0;
  padding-bottom: 0;
}

.login-reveal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin-inline-end: -8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: rgb(var(--v-theme-on-background));
  cursor: pointer;
}

.login-reveal:hover {
  background: rgba(var(--v-theme-on-background), 0.08);
}

.login-reveal:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: -3px;
}

.login-submit {
  min-height: 48px;
  margin-top: 8px;
  font-size: 1rem;
  letter-spacing: normal;
  text-indent: 0;
  text-transform: none;
}

.login-submit:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* the outline shows the focus; Vuetify's white overlay would take the text below 4.5:1 */
.login-submit:focus-visible :deep(.v-btn__overlay) {
  opacity: 0;
}

/* white on the dark theme's light-blue primary is about 2.5:1 */
.v-theme--dark .login-submit:not(.v-btn--disabled) :deep(.v-btn__content) {
  color: rgb(var(--v-theme-background));
}

/* !important: Vuetify's bg-primary class sets the background with !important */
.login-submit.v-btn--disabled {
  background-color: rgba(var(--v-theme-on-background), 0.12) !important;
}

.login-submit.v-btn--disabled :deep(.v-btn__overlay) {
  opacity: 0;
}

.login-submit.v-btn--disabled :deep(.v-btn__content),
.login-submit.v-btn--disabled :deep(.v-btn__loader) {
  color: rgba(var(--v-theme-on-background), 0.72);
}

.login-divider {
  margin: 24px 0;
}

.login-public {
  margin: 0;
  font-size: 1rem;
  line-height: 1.5;
}

.login-link {
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
  text-decoration: underline;
}

.login-link:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.login-note {
  margin: 16px 0 0;
  font-size: 0.875rem;
  line-height: 1.5;
}
</style>
