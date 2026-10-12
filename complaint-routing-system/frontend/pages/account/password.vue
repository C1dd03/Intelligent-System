<!-- Change the own password. -->
<template>
  <div style="max-width: 520px">
    <h1 class="text-h5 mb-4">Change password</h1>
    <v-alert v-if="done" type="success" variant="tonal" class="mb-4" role="status">
      Password changed. Other sessions keep working until their tokens expire (within 8 hours).
    </v-alert>
    <form v-else @submit.prevent="submit">
      <ApiErrorAlert :error="error" />
      <v-text-field v-model="current" label="Current password" type="password" autocomplete="current-password" data-testid="current" />
      <v-text-field v-model="next" label="New password" type="password" autocomplete="new-password" :error-messages="policy ? [policy] : []" data-testid="next" />
      <v-text-field v-model="confirm" label="Confirm new password" type="password" autocomplete="new-password" :error-messages="mismatch ? ['The two passwords differ.'] : []" data-testid="confirm" />
      <v-btn type="submit" color="primary" variant="flat" :disabled="!canSubmit || busy" :loading="busy">Change password</v-btn>
    </form>
  </div>
</template>

<script setup lang="ts">
import { isApiError, type ApiError } from '~/utils/errors';
import { passwordProblem } from '~/utils/policy';

definePageMeta({ access: 'user', title: 'Change password' });

const api = useApi();
const auth = useAuthStore();
const current = ref('');
const next = ref('');
const confirm = ref('');
const busy = ref(false);
const done = ref(false);
const error = ref<ApiError | null>(null);

const policy = computed(() => (next.value ? passwordProblem(next.value, auth.user?.username ?? '') : null));
const mismatch = computed(() => !!confirm.value && confirm.value !== next.value);
const canSubmit = computed(() => !!current.value && !!next.value && !policy.value && confirm.value === next.value);

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  busy.value = true;
  error.value = null;
  try {
    await api.changePassword({ current_password: current.value, new_password: next.value });
    done.value = true;
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Changing the password failed.'] };
  } finally {
    busy.value = false;
  }
}
</script>
