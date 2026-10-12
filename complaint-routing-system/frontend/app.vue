<!--
  Nuxt root component: renders the active layout and page. The document title
  is "<page title> · Complaint Routing System", from each page's
  definePageMeta({ title }); the document language (lang="en") is set in
  nuxt.config.ts.
-->
<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>

<script setup lang="ts">
const route = useRoute();
useHead({
  title: () => route.meta.title,
  titleTemplate: (title?: string) => (title ? `${title} · Complaint Routing System` : 'Complaint Routing System'),
});
</script>
