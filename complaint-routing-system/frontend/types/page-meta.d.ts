/**
 * `definePageMeta({ access, title, fullWidth })`: who may open a page (enforced
 * by middleware/auth.global.ts), the page's document title (app.vue), and
 * whether the default layout gives it the whole window width instead of 1100px.
 */
import type { Role } from '~/utils/policy';

export type PageAccess = 'public' | 'user' | Role[];

declare module '#app' {
  interface PageMeta {
    access?: PageAccess;
    title?: string;
    fullWidth?: boolean;
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    access?: PageAccess;
    title?: string;
    fullWidth?: boolean;
  }
}

export {};
