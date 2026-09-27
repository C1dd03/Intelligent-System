// Nuxt configuration -- STRUCTURE PHASE (minimal, documented).
// The frontend talks to the backend only; the backend URL is the single
// runtime setting. Vuetify is wired through plugins/ in the frontend phase.
export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  ssr: true,
  modules: ['@pinia/nuxt'],
  css: ['~/assets/styles/main.scss'],
  build: {
    transpile: ['vuetify'],
  },
  runtimeConfig: {
    public: {
      // Browser-facing backend URL; docker-compose sets NUXT_PUBLIC_API_BASE.
      apiBase: 'http://localhost:3001/api',
    },
  },
  typescript: {
    strict: true,
  },
});
