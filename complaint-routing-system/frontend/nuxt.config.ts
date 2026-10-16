// Nuxt configuration (roadmap step 5).
// Single-page app (decision G1): bearer tokens live in the browser session,
// the tool is internal and runs on the host, so ssr is off. The frontend talks
// to the backend only; `runtimeConfig.public.apiBase` is its single service
// setting and NUXT_PUBLIC_API_BASE overrides it (frontend/.env). Vuetify is
// wired with vite-plugin-vuetify (auto-import) and the plugin in plugins/.
import vuetify, { transformAssetUrls } from 'vite-plugin-vuetify';

export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  ssr: false,
  // the interface is English only; page titles come from definePageMeta({ title }) (app.vue)
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'Complaint Routing System',
    },
  },
  modules: [
    '@pinia/nuxt',
    (_options, nuxt) => {
      nuxt.hooks.hook('vite:extendConfig', (config) => {
        (config.plugins as unknown as unknown[]).push(vuetify({ autoImport: true }));
      });
    },
  ],
  // components are referenced by file name (ApiErrorAlert, SuggestionPanel, ...), not prefixed by folder
  components: [{ path: '~/components', pathPrefix: false }],
  css: ['vuetify/styles', '~/assets/styles/main.scss'],
  build: {
    transpile: ['vuetify'],
  },
  vite: {
    vue: { template: { transformAssetUrls } },
  },
  devServer: {
    // Local development port; NUXT_PORT overrides it.
    port: Number(process.env.NUXT_PORT ?? 3000),
  },
  runtimeConfig: {
    public: {
      // Browser-facing backend API base; overridden by NUXT_PUBLIC_API_BASE.
      apiBase: 'http://localhost:3001/api',
      // Complaint map (components/location/LocationMap.vue). Tiles are the only
      // thing the browser loads from elsewhere; address lookups go through the
      // backend. The OpenStreetMap tile servers are for light use only: set
      // NUXT_PUBLIC_MAP_TILE_URL to a tile provider you may use in production.
      mapTileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      mapAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      // "lat,lng" where the map opens before a location is chosen; set it to the service area
      // (NUXT_PUBLIC_MAP_CENTER, NUXT_PUBLIC_MAP_ZOOM). Default: New York City.
      mapCenter: '40.7128,-74.0060',
      mapZoom: 11,
    },
  },
  typescript: {
    strict: true,
  },
});
