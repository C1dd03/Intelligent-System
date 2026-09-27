// Nuxt configuration (minimal, documented).
// The frontend talks to the backend only; the backend URL is its single
// service setting. Nuxt overrides `runtimeConfig.public.apiBase` from the
// NUXT_PUBLIC_API_BASE environment variable (frontend/.env, see .env.example).
// Vuetify is wired through plugins/ in the frontend phase.
export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  ssr: true,
  modules: ['@pinia/nuxt'],
  css: ['~/assets/styles/main.scss'],
  build: {
    transpile: ['vuetify'],
  },
  devServer: {
    // Local development port; NUXT_PORT overrides it.
    port: Number(process.env.NUXT_PORT ?? 3000),
  },
  runtimeConfig: {
    public: {
      // Browser-facing backend API base; overridden by NUXT_PUBLIC_API_BASE.
      apiBase: 'http://localhost:3001/api',
    },
  },
  typescript: {
    strict: true,
  },
});
