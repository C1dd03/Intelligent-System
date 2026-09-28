<!-- A timestamp in the browser's local time; the ISO UTC value is in the title. -->
<template>
  <time :datetime="iso ?? undefined" :title="isoTitle(iso)">{{ formatLocal(iso) }}</time>
</template>

<script setup lang="ts">
import { formatLocal, isoTitle } from '~/utils/format';

defineProps<{ iso: string | null | undefined }>();
</script>
