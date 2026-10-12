<!-- Sign in with username and password; the backend issues an 8-hour bearer token. -->
<template>
  <form @submit.prevent="submit">
    <h1 class="text-h6 text-center mb-4" data-testid="login-heading">Sign in</h1>
    <v-alert v-if="expired" type="info" variant="tonal" density="compact" class="mb-4">Your session has ended. Please sign in again.</v-alert>
    <v-alert v-if="message" type="error" variant="tonal" density="compact" class="mb-4" role="alert" data-testid="login-error">{{ message }}</v-alert>
    <v-text-field v-model="username" label="Username" autocomplete="username" autofocus required data-testid="username" />
    <v-text-field v-model="password" label="Password" type="password" autocomplete="current-password" required data-testid="password" />
    <v-btn type="submit" color="primary" variant="flat" block :disabled="!username || !password || busy" :loading="busy" data-testid="sign-in">Sign in</v-btn>
    <p class="text-caption text-medium-emphasis mt-4 mb-0">Accounts are created by an administrator. Submitting a complaint does not require an account.</p>
  </form>
</template>

<script setup lang="ts">
import { toApiError } from '~/utils/errors';

definePageMeta({ layout: 'auth', access: 'public', title: 'Sign in' });

const route = useRoute();
const auth = useAuthStore();
const config = useRuntimeConfig();
const username = ref('');
const password = ref('');
const busy = ref(false);
const message = ref<string | null>(null);
const expired = computed(() => route.query.reason === 'expired');

async function submit(): Promise<void> {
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
