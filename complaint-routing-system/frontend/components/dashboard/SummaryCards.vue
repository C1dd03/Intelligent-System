<!--
  The first two dashboard sections. "Where complaints stand": complaints, awaiting a decision and decided as
  cards, with actions to the queue and History, and the status bar in its own card. "Decisions": Approved
  (confirmed / corrected), Rejected and, when there are any, Referred, each counting every latest decision by its
  stored value; the override rate, labelled for what it is; and the breakdown that separates decisions made with
  the model's suggestion visible from blind labels, which are independent human labels and never a confirmation
  of a visible suggestion. A complaint forwarded to another office is still awaiting a decision. No
  model-performance figure exists here. The wrapper has display: contents, so the two sections take their own
  places in the page's grid.
-->
<template>
  <div class="dashboard-summary">
    <section class="dashboard-section dashboard-area--stand">
      <h2 class="dashboard-h2">Where complaints stand</h2>
      <div class="stand">
        <dl class="stand__figures">
          <DashboardFigure label="Complaints" :value="summary.complaints" testid="complaints" :icon="mdiInboxMultipleOutline" tone="primary" />
          <DashboardFigure label="Awaiting a decision" :value="summary.pending" testid="pending" :note="pendingNote" :icon="mdiClockOutline" tone="warning">
            <dd class="figure-action">
              <NuxtLink to="/review" class="dashboard-link">Open the queue <v-icon :icon="mdiArrowRight" size="18" aria-hidden="true" /></NuxtLink>
            </dd>
          </DashboardFigure>
          <DashboardFigure label="Decided" :value="summary.reviewed" testid="reviewed" :icon="mdiCheckAll" tone="success">
            <dd class="figure-action">
              <NuxtLink to="/history" class="dashboard-link">Open History <v-icon :icon="mdiArrowRight" size="18" aria-hidden="true" /></NuxtLink>
            </dd>
          </DashboardFigure>
        </dl>
        <div class="dashboard-card stand__status">
          <StatusBar :summary="summary" />
        </div>
      </div>
    </section>

    <section class="dashboard-card dashboard-area--decisions">
      <h2 class="dashboard-h2">Decisions</h2>
      <dl class="decisions__counts">
        <DashboardFigure
          label="Approved: suggested category" :value="summary.decisions.confirmed" testid="confirmed"
          :note="blindNote(summary.blind_labels.matched, 'matched the model')" :icon="mdiCheckCircleOutline" tone="success"
        />
        <DashboardFigure
          label="Approved: other category" :value="summary.decisions.corrected" testid="corrected"
          :note="blindNote(summary.blind_labels.differed, 'differed from the model')" :icon="mdiSwapHorizontalCircleOutline" tone="primary"
        />
        <DashboardFigure label="Rejected (not valid)" :value="summary.rejected" testid="rejected" :icon="mdiCloseCircleOutline" tone="error" />
        <DashboardFigure
          v-if="showReferred" label="Referred" :value="summary.decisions.referred" testid="referred"
          :note="summary.blind_labels.referred > 0 ? `incl. ${fmt(summary.blind_labels.referred)} blind` : null" :icon="mdiArrowRightCircleOutline" tone="secondary"
        />
        <DashboardFigure
          label="Override rate" :value="overrideRate" testid="override-rate" :icon="mdiSwapHorizontal" tone="secondary"
          note="share of approved or referred complaints where the office changed the category or department (rejections not counted)"
        />
      </dl>
      <div class="decisions__more">
        <div class="breakdown" data-testid="decision-breakdown">
          <h3 class="dashboard-h3">How the decisions were made (latest review per complaint)</h3>
          <dl class="breakdown__rows">
            <div class="breakdown__row">
              <dt><v-icon :icon="mdiEyeOutline" size="18" aria-hidden="true" class="breakdown__icon" />With the model's suggestion visible</dt>
              <dd data-testid="with-suggestion">
                Confirmed <b>{{ fmt(summary.with_suggestion_shown.confirmed) }}</b> · Corrected <b>{{ fmt(summary.with_suggestion_shown.corrected) }}</b> · Referred <b>{{ fmt(summary.with_suggestion_shown.referred) }}</b>
              </dd>
            </div>
            <div class="breakdown__row">
              <dt><v-icon :icon="mdiEyeOffOutline" size="18" aria-hidden="true" class="breakdown__icon" />Blind labels (suggestion hidden; independent human labels)</dt>
              <dd data-testid="blind-labels">
                Matched the model <b>{{ fmt(summary.blind_labels.matched) }}</b> · Differed from the model <b>{{ fmt(summary.blind_labels.differed) }}</b> · Referred <b>{{ fmt(summary.blind_labels.referred) }}</b>
              </dd>
            </div>
          </dl>
          <p class="dashboard-callout">
            <v-icon :icon="mdiInformationOutline" size="18" aria-hidden="true" class="dashboard-callout__icon" />
            <span>
              A blind label that matched the model is stored as "confirmed" and is included in Confirmed above, but the reviewer did not see
              the suggestion: it is an independent agreement, not an acceptance of the suggestion.
            </span>
          </p>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import {
  mdiArrowRight, mdiArrowRightCircleOutline, mdiCheckAll, mdiCheckCircleOutline, mdiClockOutline, mdiCloseCircleOutline, mdiEyeOffOutline,
  mdiEyeOutline, mdiInboxMultipleOutline, mdiInformationOutline, mdiSwapHorizontal, mdiSwapHorizontalCircleOutline,
} from '@mdi/js';

import type { DashboardSummary } from '~/types';
import { NO_VALUE } from '~/utils/confidence';

const props = defineProps<{ summary: DashboardSummary }>();
const fmt = (n: number): string => n.toLocaleString();

const blindNote = (n: number, what: string): string | null => (n > 0 ? `incl. ${fmt(n)} blind ${n === 1 ? 'label' : 'labels'} that ${what}` : null);
// for an office: forwarded to it by another office; for every office: forwarded and waiting at the receiving office
const pendingNote = computed(() => (props.summary.forwarded > 0
  ? `incl. ${fmt(props.summary.forwarded)} ${props.summary.department ? 'forwarded here by another office' : 'forwarded to another office'}`
  : null));
// the decision form no longer offers referring: show it only while older referrals exist
const showReferred = computed(() => props.summary.decisions.referred > 0);

const overrideRate = computed(() =>
  props.summary.override_rate === null || props.summary.override_rate === undefined ? NO_VALUE : `${(props.summary.override_rate * 100).toFixed(1)} %`,
);
</script>

<style scoped>
.dashboard-summary {
  display: contents;
}

.stand {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--dash-gap, 16px);
}

.stand__figures,
.decisions__counts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(176px, 1fr));
  gap: var(--dash-gap, 16px);
  margin: 0;
}

.decisions__counts {
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}

.stand__status {
  display: flex;
  flex-direction: column;
  justify-content: center;
}

/* beside the number, so the card needs no extra row for it */
.figure-action {
  grid-area: action;
  margin: 8px 0 0;
}

.decisions__counts :deep(.figure) {
  border-color: transparent;
  background: rgba(var(--v-theme-on-surface), 0.03);
}

.decisions__more {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--dash-gap, 16px);
  margin-top: var(--dash-gap, 16px);
}

.breakdown__rows {
  display: grid;
  gap: 12px;
  margin: 0;
}

.breakdown__row dt {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.875rem;
  font-weight: 600;
}

.breakdown__icon {
  flex: none;
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.breakdown__row dd {
  margin: 4px 0 0 26px;
}

.breakdown__row b {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

@media (min-width: 960px) {
  .stand {
    grid-template-columns: minmax(0, 3fr) minmax(0, 1.35fr);
  }

  /* the override rate carries its definition: a double-width tile keeps it to two or three lines */
  .decisions__counts :deep(.figure:last-child) {
    grid-column: span 2;
  }
}
</style>
