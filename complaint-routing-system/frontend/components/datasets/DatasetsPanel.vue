<!--
  Admin "Datasets" tab (roadmap step 6): random blind-labelling sample,
  versioned export of the labelled complaints, and the recorded versions with
  a hash-checked CSV download. Nothing here trains or changes the model.
-->
<template>
  <div>
    <v-alert type="info" variant="tonal" density="compact" class="mb-4" data-testid="datasets-note">
      Exports contain raw complaint text. Split any future training by duplicate_group. Exports never train or change the model.
    </v-alert>
    <ApiErrorAlert :error="error" />

    <v-row>
      <v-col cols="12" md="5">
        <v-card variant="outlined" class="mb-4">
          <v-card-title class="text-subtitle-1">Blind labelling sample</v-card-title>
          <v-card-text>
            <p class="text-caption text-medium-emphasis">
              Picks complaints at random among those with a prediction, no review and no assignment, so blind labels stay representative.
              Reviewers then label them without seeing the suggestion. Assignments cannot be undone.
            </p>
            <v-text-field
              v-model="sampleCount"
              label="How many"
              type="number"
              min="1"
              max="500"
              :error-messages="sampleProblem ? [sampleProblem] : []"
              data-testid="sample-count"
            />
            <v-btn color="info" variant="flat" :disabled="!!sampleProblem || busy" :loading="busy && action === 'sample'" data-testid="sample-submit" @click="sample">
              Assign random sample
            </v-btn>
            <p v-if="sampleResult" class="mt-3 mb-0" role="status" data-testid="sample-result">
              Assigned {{ sampleResult.assigned }} of {{ sampleResult.requested }} requested.
            </p>
          </v-card-text>
        </v-card>
      </v-col>

      <v-col cols="12" md="7">
        <v-card variant="outlined" class="mb-4">
          <v-card-title class="text-subtitle-1">Create export</v-card-title>
          <v-card-text>
            <v-text-field v-model="description" label="Description (optional)" counter="500" maxlength="500" data-testid="export-description" />
            <v-select
              v-model="minLabelQuality"
              :items="LABEL_QUALITIES"
              item-title="title"
              item-value="value"
              label="Minimum label quality"
              data-testid="export-min-quality"
            />
            <v-checkbox v-model="blindOnly" label="Blind labels only (made without seeing the suggestion)" density="compact" hide-details data-testid="export-blind-only" />
            <v-btn color="primary" variant="flat" class="mt-2" :disabled="busy" :loading="busy && action === 'export'" data-testid="export-submit" @click="createExport">
              Create export
            </v-btn>
            <dl v-if="manifest" class="manifest mt-4" role="status" data-testid="export-summary">
              <dt>Version</dt><dd>{{ manifest.version_id }}</dd>
              <dt>Records</dt><dd data-testid="summary-records">{{ manifest.records }}</dd>
              <dt>Referred, not exported</dt><dd>{{ manifest.referred_not_exported }}</dd>
              <dt>Duplicate groups</dt><dd>{{ manifest.duplicate_groups }}</dd>
              <dt>Rows in duplicate groups</dt><dd>{{ manifest.rows_in_duplicate_groups }}</dd>
              <dt>Blind rows</dt><dd>{{ manifest.blind_rows }}</dd>
              <dt>By category</dt><dd>{{ counts(manifest.by_category) }}</dd>
              <dt>By decision</dt><dd>{{ counts(manifest.by_decision) }}</dd>
              <dt>Model versions</dt><dd>{{ manifest.model_versions.join(', ') || '—' }}</dd>
            </dl>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>

    <v-card variant="outlined" class="table-scroll">
      <v-card-title class="text-subtitle-1 d-flex align-center justify-space-between flex-wrap ga-2">
        Versions
        <v-btn variant="text" size="small" :prepend-icon="mdiRefresh" :loading="loading" @click="loadVersions">Refresh</v-btn>
      </v-card-title>
      <v-table density="compact">
        <thead>
          <tr>
            <th scope="col">Version</th><th scope="col">Created</th><th scope="col">Description</th><th scope="col">Records</th>
            <th scope="col">Duplicate groups</th><th scope="col">Criteria</th><th scope="col">SHA-256</th><th scope="col">File</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!loading && !versions.length"><td colspan="8" class="text-center text-medium-emphasis py-4">No export yet.</td></tr>
          <tr v-for="v in versions" :key="v.version_id" :data-testid="`version-${v.version_id}`">
            <td class="mono">{{ v.version_id }}</td>
            <td class="text-no-wrap">{{ v.created_at_utc }}</td>
            <td>{{ v.description || '—' }}</td>
            <td>{{ v.record_count }}</td>
            <td>{{ v.duplicate_groups }}</td>
            <td>{{ labelQualityLabel(v.criteria.min_label_quality) }}<span v-if="v.criteria.blind_only">, blind only</span></td>
            <td class="mono" :title="v.sha256">{{ v.sha256.slice(0, 12) }}</td>
            <td><v-btn size="small" variant="text" :disabled="busy" :data-testid="`download-${v.version_id}`" @click="download(v.version_id)">Download CSV</v-btn></td>
          </tr>
        </tbody>
      </v-table>
    </v-card>
  </div>
</template>

<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';

import type { DatasetVersion, ExportManifest, LabelQuality, SampleResult } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import { LABEL_QUALITIES, labelQualityLabel } from '~/utils/format';

const api = useApi();
const versions = ref<DatasetVersion[]>([]);
const loading = ref(false);
const busy = ref(false);
const action = ref<'sample' | 'export' | 'download' | null>(null);
const error = ref<ApiError | null>(null);

const sampleCount = ref<string | number>('20');
const sampleResult = ref<SampleResult | null>(null);
const sampleProblem = computed(() => {
  const n = Number(sampleCount.value);
  return Number.isInteger(n) && n >= 1 && n <= 500 ? null : 'Enter a whole number from 1 to 500.';
});

const description = ref('');
const minLabelQuality = ref<LabelQuality>('single_review');
const blindOnly = ref(false);
const manifest = ref<ExportManifest | null>(null);

const counts = (map: Record<string, number>): string => Object.entries(map).map(([k, n]) => `${k}: ${n}`).join(', ') || '—';
const fail = (e: unknown, fallback: string): ApiError => (isApiError(e) ? e : { status: 0, messages: [fallback] });

async function run(kind: 'sample' | 'export' | 'download', fallback: string, fn: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  action.value = kind;
  error.value = null;
  try {
    await fn();
  } catch (e) {
    error.value = fail(e, fallback);
  } finally {
    busy.value = false;
    action.value = null;
  }
}

async function loadVersions(): Promise<void> {
  loading.value = true;
  try {
    versions.value = await api.listDatasets();
  } catch (e) {
    error.value = fail(e, 'Could not load the dataset versions.');
  } finally {
    loading.value = false;
  }
}

const sample = () => run('sample', 'Assigning the sample failed.', async () => {
  sampleResult.value = await api.sampleBlind(Number(sampleCount.value));
});

const createExport = () => run('export', 'Creating the export failed.', async () => {
  manifest.value = await api.createExport({ description: description.value, min_label_quality: minLabelQuality.value, blind_only: blindOnly.value });
  await loadVersions();
});

const download = (versionId: string) => run('download', 'Downloading the file failed.', async () => {
  const blob = await api.downloadDataset(versionId);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = `labelled_complaints_${versionId}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
});

onMounted(loadVersions);
</script>

<style scoped>
.manifest {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.25rem 1rem;
  margin: 0;
}
.manifest dt { font-weight: 600; }
.manifest dd { margin: 0; }
@media (max-width: 480px) {
  .manifest { grid-template-columns: 1fr; }
}
</style>
