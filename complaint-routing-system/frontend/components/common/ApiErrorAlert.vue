<!-- Shows the backend's error messages verbatim (one line per message). -->
<template>
  <v-alert v-if="error" type="error" variant="tonal" class="mb-4" role="alert" :title="title">
    <ul v-if="error.messages.length > 1" class="pl-4 mb-0">
      <li v-for="m in error.messages" :key="m">{{ m }}</li>
    </ul>
    <span v-else>{{ error.messages[0] }}</span>
  </v-alert>
</template>

<script setup lang="ts">
import type { ApiError } from '~/utils/errors';

defineProps<{ error: ApiError | null; title?: string }>();
</script>
