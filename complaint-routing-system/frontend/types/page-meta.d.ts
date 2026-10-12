/**
 * `definePageMeta({ access, title })`: who may open a page (enforced by
 * middleware/auth.global.ts) and the page's document title (app.vue).
 */
import type { Role } from '~/utils/policy';

export type PageAccess = 'public' | 'user' | Role[];

declare module '#app' {
  interface PageMeta {
    access?: PageAccess;
    title?: string;
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    access?: PageAccess;
    title?: string;
  }
}

export {};
