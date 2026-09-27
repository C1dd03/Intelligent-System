<!-- Nuxt error page -- STRUCTURE PHASE PLACEHOLDER. Styled in the frontend phase. -->
<template>
  <main class="placeholder">
    <h1>Something went wrong</h1>
    <p>{{ error?.statusCode }} {{ error?.statusMessage }}</p>
    <button type="button" @click="handleError">Back to start</button>
  </main>
</template>

<script setup lang="ts">
import type { NuxtError } from '#app';
defineProps<{ error?: NuxtError }>();
const handleError = () => clearError({ redirect: '/' });
</script>
