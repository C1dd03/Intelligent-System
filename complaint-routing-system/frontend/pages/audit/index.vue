<!--
  The audit trail (superadmin only): who did what and when, newest first, read
  only. Filter by an exact action or entity id; "Load older" pages back. The
  details never contain complaint text or password material (the backend
  refuses to record them).
-->
<template>
  <div>
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-4">
      <h1 class="text-h5">Audit trail</h1>
      <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" data-testid="audit-refresh" @click="load(true)">Refresh</v-btn>
    </div>
    <p class="text-body-2 text-medium-emphasis mb-3">
      Every recorded action, newest first. Entries cannot be changed or deleted. Anonymous submissions and command-line actions have no account.
    </p>
    <form class="d-flex flex-wrap ga-2 align-start mb-3" aria-label="Filter the audit trail" @submit.prevent="load(true)">
      <v-combobox
        v-model="action" :items="KNOWN_ACTIONS" label="Action (exact)" density="compact" clearable hide-details
        style="min-width: 260px" data-testid="audit-action"
      />
      <v-text-field v-model="entityId" label="Entity id (exact)" density="compact" clearable hide-details style="min-width: 300px" data-testid="audit-entity" />
      <v-btn type="submit" variant="outlined" :disabled="loading" data-testid="audit-filter">Apply</v-btn>
    </form>
    <p v-if="filterProblem" class="text-error text-body-2 mb-2" role="alert" data-testid="audit-filter-problem">{{ filterProblem }}</p>
    <ApiErrorAlert :error="error" />
    <v-card v-if="!loading && !entries.length && !error" variant="tonal" class="pa-6 text-center" data-testid="audit-empty">No entries match.</v-card>
    <v-card v-else variant="outlined" class="table-scroll">
      <v-table density="compact">
        <thead>
          <tr><th scope="col">When</th><th scope="col">Account</th><th scope="col">Action</th><th scope="col">Entity</th><th scope="col">Details</th></tr>
        </thead>
        <tbody>
          <tr v-for="e in entries" :key="e.audit_id" :data-testid="`audit-row-${e.audit_id}`">
            <td class="text-no-wrap"><LocalTime :iso="e.occurred_at_utc" /></td>
            <td>{{ e.actor_username ?? (e.actor_user_id ? 'unknown account' : '—') }}</td>
            <td class="mono">{{ e.action }}</td>
            <td><span class="text-medium-emphasis">{{ e.entity_type }}</span> <span class="mono">{{ e.entity_id ?? '' }}</span></td>
            <td class="mono details-cell">{{ detailsText(e.details) }}</td>
          </tr>
        </tbody>
      </v-table>
    </v-card>
    <div class="d-flex justify-center mt-3">
      <v-btn v-if="hasMore" variant="outlined" :loading="loading" :disabled="loading" data-testid="audit-older" @click="load(false)">Load older</v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';

import type { AuditEntry } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';

definePageMeta({ access: ['superadmin'], title: 'Audit trail' });

const PAGE = 100;
const ACTION_PATTERN = /^[a-z_]+\.[a-z_]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Suggestions only; any exact action name can be typed. */
const KNOWN_ACTIONS = [
  'complaint.submitted', 'prediction.recorded', 'prediction.failed', 'prediction.revealed',
  'review.recorded', 'review.label_quality_set', 'review.excluded', 'blind.assigned',
  'user.created', 'user.updated', 'user.password_reset', 'user.password_changed', 'auth.login_succeeded', 'auth.login_failed',
  'dataset.exported', 'dataset.integrity_failed',
];

const api = useApi();
const entries = ref<AuditEntry[]>([]);
const loading = ref(false);
const error = ref<ApiError | null>(null);
const hasMore = ref(false);
const action = ref<string | null>(null);
const entityId = ref<string | null>(null);

const filterProblem = computed(() => {
  const a = action.value?.trim();
  if (a && !ACTION_PATTERN.test(a)) return 'Action: an exact name such as user.updated.';
  const id = entityId.value?.trim();
  if (id && id.length > 64) return 'Entity id: at most 64 characters.';
  return '';
});

function detailsText(details: Record<string, unknown> | null): string {
  if (!details || !Object.keys(details).length) return '';
  return Object.entries(details).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' · ');
}

/** fresh = from the newest entry; otherwise the page after the last one shown. */
async function load(fresh: boolean): Promise<void> {
  if (filterProblem.value || loading.value) return;
  loading.value = true;
  error.value = null;
  try {
    const last = entries.value[entries.value.length - 1];
    const page = await api.auditTrail({
      limit: PAGE,
      action: action.value?.trim() || undefined,
      entity_id: entityId.value?.trim() || undefined,
      before_id: !fresh && last && UUID_PATTERN.test(last.audit_id) ? last.audit_id : undefined,
    });
    entries.value = fresh ? page : [...entries.value, ...page];
    hasMore.value = page.length === PAGE;
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the audit trail.'] };
  } finally {
    loading.value = false;
  }
}

onMounted(() => load(true));
</script>

<style scoped>
.details-cell {
  font-size: 0.8rem;
  word-break: break-word;
}
</style>
