<!--
  Start page: reviewers go to their queue, admins (who supervise, not decide) to the history, superadmins to the dashboard,
  everyone else to the submit form.
-->
<template>
  <div class="text-center py-8 text-medium-emphasis">Redirecting…</div>
</template>

<script setup lang="ts">
definePageMeta({ access: 'public', title: 'Redirecting' });

const START: Record<string, string> = { reviewer: '/review', admin: '/history', superadmin: '/dashboard' };

const auth = useAuthStore();
await navigateTo((auth.role && START[auth.role]) || '/complaints/new', { replace: true });
</script>
