/**
 * Vuetify with SVG icons (@mdi/js, no web font, no CDN) and two themes built
 * from the tokens in assets/styles/variables.scss. The dark theme follows the
 * OS preference.
 */
import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi-svg';

export const BRAND = { primary: '#1f5f8b', warning: '#a15c00', error: '#a13a2f' } as const;

function prefersDark(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export default defineNuxtPlugin((nuxtApp) => {
  const vuetify = createVuetify({
    icons: { defaultSet: 'mdi', aliases, sets: { mdi } },
    theme: {
      defaultTheme: prefersDark() ? 'dark' : 'light',
      themes: {
        light: {
          dark: false,
          colors: { primary: BRAND.primary, secondary: '#4a6572', warning: BRAND.warning, error: BRAND.error, success: '#2e7d32', background: '#f6f8fa', surface: '#ffffff' },
        },
        dark: {
          dark: true,
          colors: { primary: '#6fa8d6', secondary: '#9fb4bf', warning: '#e0a04a', error: '#e0776a', success: '#7bc47f', background: '#121417', surface: '#1c1f24' },
        },
      },
    },
    defaults: {
      VTextField: { variant: 'outlined', density: 'comfortable' },
      VTextarea: { variant: 'outlined' },
      VSelect: { variant: 'outlined', density: 'comfortable' },
      VBtn: { rounded: 'lg' },
      VCard: { rounded: 'lg' },
    },
  });
  nuxtApp.vueApp.use(vuetify);
});
