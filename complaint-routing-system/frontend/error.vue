<!-- Error page: 403 (role not allowed), 404 and anything else, with a way home. -->
<template>
  <v-app>
    <v-main class="d-flex align-center justify-center pa-4">
      <v-card max-width="520" width="100%" class="pa-4" role="alert" aria-live="polite">
        <v-card-title class="text-h5 d-flex align-center ga-2">
          <v-icon :icon="icon" :color="error?.statusCode === 403 ? 'warning' : 'error'" aria-hidden="true" />
          {{ title }}
        </v-card-title>
        <v-card-text>
          <p class="mb-2">{{ message }}</p>
          <p v-if="error?.statusCode" class="text-medium-emphasis mb-0">Error {{ error.statusCode }}</p>
        </v-card-text>
        <v-card-actions>
          <v-btn color="primary" variant="flat" @click="goHome">Go to the start page</v-btn>
        </v-card-actions>
      </v-card>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { mdiAlertCircleOutline, mdiLockOutline, mdiMagnifyRemoveOutline } from '@mdi/js';
import type { NuxtError } from '#app';

const props = defineProps<{ error?: NuxtError }>();

const title = computed(() => {
  switch (props.error?.statusCode) {
    case 403: return 'Not allowed';
    case 404: return 'Page not found';
    default: return 'Something went wrong';
  }
});
const message = computed(() => {
  switch (props.error?.statusCode) {
    case 403: return "You don't have access to this page.";
    case 404: return 'The address does not match any page of this system.';
    default: return props.error?.statusMessage || props.error?.message || 'An unexpected error occurred.';
  }
});
const icon = computed(() => {
  switch (props.error?.statusCode) {
    case 403: return mdiLockOutline;
    case 404: return mdiMagnifyRemoveOutline;
    default: return mdiAlertCircleOutline;
  }
});
useHead({ title: () => title.value });
const goHome = () => clearError({ redirect: '/' });
</script>
