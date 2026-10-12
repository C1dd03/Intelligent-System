<!-- Start page: reviewers and admins go to the queue, everyone else to the submit form. -->
<template>
  <div class="text-center py-8 text-medium-emphasis">Redirecting…</div>
</template>

<script setup lang="ts">
definePageMeta({ access: 'public', title: 'Redirecting' });

const auth = useAuthStore();
const target = auth.role === 'reviewer' || auth.role === 'admin' ? '/review' : '/complaints/new';
await navigateTo(target, { replace: true });
</script>
