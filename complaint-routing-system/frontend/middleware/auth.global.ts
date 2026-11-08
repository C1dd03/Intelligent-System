/**
 * Page access (decision F4 on the client): every page declares
 * definePageMeta({ access: 'public' | 'user' | ['reviewer','admin'] | ['admin'] }).
 * A logged-out user on a protected page goes to /login?redirect=...; a user
 * whose role is not allowed sees the 403 view. On first load the session is
 * restored from sessionStorage. The backend enforces the same rules itself;
 * this only shapes the navigation. Roles are exact (utils/policy.ts
 * roleSatisfies): office staff are `reviewer` and `department_admin`, the super
 * administrator `superadmin`.
 */
import type { PageAccess } from '~/types/page-meta';
import { roleSatisfies } from '~/utils/policy';

export default defineNuxtRouteMiddleware(async (to) => {
  const auth = useAuthStore();
  if (!auth.restored) await auth.restore();

  const access = (to.meta.access ?? 'user') as PageAccess;
  if (access === 'public') return;
  if (!auth.isLoggedIn) return navigateTo({ path: '/login', query: { redirect: to.fullPath } });
  if (access === 'user') return;
  const role = auth.role;
  if (!role || !roleSatisfies(role, access)) {
    return abortNavigation(createError({ statusCode: 403, statusMessage: "You don't have access to this page." }));
  }
});
