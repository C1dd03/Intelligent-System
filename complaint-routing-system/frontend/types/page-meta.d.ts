/** `definePageMeta({ access })`: who may open a page (enforced by middleware/auth.global.ts). */
import type { Role } from '~/utils/policy';

export type PageAccess = 'public' | 'user' | Role[];

declare module '#app' {
  interface PageMeta {
    access?: PageAccess;
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    access?: PageAccess;
  }
}

export {};
