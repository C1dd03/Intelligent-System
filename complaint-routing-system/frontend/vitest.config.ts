import { defineVitestConfig } from '@nuxt/test-utils/config';

export default defineVitestConfig({
  test: {
    environment: 'nuxt',
    environmentOptions: {
      nuxt: {
        domEnvironment: 'happy-dom',
      },
    },
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.spec.ts'],
    testTimeout: 30000,
    // Nuxt's test environment can take more than vitest's default 10 s to start while the dev servers run.
    hookTimeout: 60000,
  },
});
