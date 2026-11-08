<!--
  Start page: office staff (reviewers, department admins) go to their office's queue, the super administrator to the
  dashboard, everyone else (complainants need no account) to the submit form.
-->
<template>
  <div class="text-center py-8 text-medium-emphasis">Redirecting…</div>
</template>

<script setup lang="ts">
definePageMeta({ access: 'public', title: 'Redirecting' });

const START: Record<string, string> = { reviewer: '/review', department_admin: '/review', superadmin: '/dashboard' };

const auth = useAuthStore();
await navigateTo((auth.role && START[auth.role]) || '/complaints/new', { replace: true });
</script>
