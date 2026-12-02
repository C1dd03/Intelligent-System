<!--
  App shell: app bar with the system name, navigation filtered by role (the current page marked with a pill and
  aria-current), the account menu (initials, name, role and office) or "Sign in"; a drawer on small screens. The bar
  is the primary colour in light and the surface colour in dark, where white on the light primary would be about
  2.5:1. Content is 1100px wide unless the page asks for the full width (definePageMeta fullWidth).
-->
<template>
  <v-app>
    <v-app-bar :color="isDark ? 'surface' : 'primary'" density="comfortable" flat class="app-bar" :class="{ 'app-bar--dark': isDark }">
      <v-app-bar-title>
        <NuxtLink to="/" class="app-brand">
          <span class="app-brand__mark" aria-hidden="true"><v-icon :icon="mdiMessageArrowRightOutline" size="20" /></span>
          <span class="app-brand__name">Complaint Routing System</span>
        </NuxtLink>
      </v-app-bar-title>
      <nav aria-label="Main" class="app-nav d-none d-md-flex">
        <v-btn
          v-for="item in navItems" :key="item.to" :to="item.to" variant="text" color="white" class="app-nav__item" :prepend-icon="item.icon"
          :aria-current="isCurrent(item.to) ? 'page' : undefined"
        >{{ item.label }}</v-btn>
      </nav>
      <v-menu v-if="auth.isLoggedIn && auth.user" location="bottom end">
        <template #activator="{ props: menuProps }">
          <v-btn v-bind="menuProps" variant="text" color="white" class="app-nav__item app-account" :aria-label="`User menu: ${auth.user.display_name}`">
            <span class="app-account__avatar" aria-hidden="true">{{ initials }}</span>
            <span class="app-account__name">{{ auth.user.display_name }}</span>
            <v-icon :icon="mdiChevronDown" size="18" aria-hidden="true" />
          </v-btn>
        </template>
        <v-list density="compact" min-width="240">
          <v-list-item :title="auth.user.display_name" :subtitle="userSubtitle" data-testid="user-subtitle">
            <template #prepend>
              <span class="app-account__avatar app-account__avatar--menu" aria-hidden="true">{{ initials }}</span>
            </template>
          </v-list-item>
          <v-divider />
          <v-list-item to="/account/password" :prepend-icon="mdiKeyOutline" title="Change password" />
          <v-list-item :prepend-icon="mdiLogout" title="Sign out" @click="signOut" />
        </v-list>
      </v-menu>
      <v-btn v-else to="/login" variant="text" color="white" class="app-nav__item" :prepend-icon="mdiLogin">Sign in</v-btn>
      <v-app-bar-nav-icon class="d-md-none app-nav__item" aria-label="Open navigation" @click="drawer = !drawer" />
    </v-app-bar>

    <v-navigation-drawer v-model="drawer" temporary location="right" class="d-md-none">
      <v-list nav>
        <v-list-item v-for="item in navItems" :key="item.to" :to="item.to" :prepend-icon="item.icon" :title="item.label" @click="drawer = false" />
      </v-list>
    </v-navigation-drawer>

    <v-main>
      <v-container :class="fullWidth ? 'py-4 px-4 px-lg-6' : 'py-6'" :fluid="fullWidth" :style="fullWidth ? undefined : 'max-width: 1100px'">
        <slot />
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import {
  mdiChartBoxOutline, mdiChevronDown, mdiClipboardCheckOutline, mdiCogOutline, mdiHistory, mdiKeyOutline, mdiLogin, mdiLogout,
  mdiMessageArrowRightOutline, mdiMessagePlusOutline, mdiShieldSearch,
} from '@mdi/js';
import { useTheme } from 'vuetify';

import { isOfficeRole, isSuperadmin, type Role, ROLE_LABELS } from '~/utils/policy';

const auth = useAuthStore();
const route = useRoute();
const theme = useTheme();
const drawer = ref(false);
/** the dashboard fills the window; every other page keeps the 1100px column */
const fullWidth = computed(() => route.meta.fullWidth === true);
const isDark = computed(() => theme.global.current.value.dark);
/** the section a page belongs to: /review/<id> is still Review */
const isCurrent = (to: string): boolean => route.path === to || route.path.startsWith(`${to}/`);
/** up to two initials of the display name, for the account button */
const initials = computed(() => (auth.user?.display_name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join(''));

const navItems = computed(() => {
  const role = auth.role;
  const staff = isOfficeRole(role) || isSuperadmin(role);
  // submitting is for the public (signed out); signed-in accounts monitor complaints
  const items = auth.isLoggedIn ? [] : [{ to: '/complaints/new', label: 'Submit', icon: mdiMessagePlusOutline }];
  if (staff) {
    // office staff work their office's queue; the super administrator views every office
    items.push({ to: '/review', label: isSuperadmin(role) ? 'Complaints' : 'Review', icon: mdiClipboardCheckOutline });
    items.push({ to: '/history', label: 'History', icon: mdiHistory });
    items.push({ to: '/dashboard', label: 'Dashboard', icon: mdiChartBoxOutline });
  }
  // one account per office: the department admin's reviewer page stays at /admin, unlinked, for when an office gets reviewer accounts
  if (isSuperadmin(role)) {
    items.push({ to: '/admin', label: 'Admin', icon: mdiCogOutline });
    items.push({ to: '/audit', label: 'Audit', icon: mdiShieldSearch });
  }
  return items;
});

const userSubtitle = computed(() => {
  const u = auth.user;
  if (!u) return '';
  return [u.username, ROLE_LABELS[u.role as Role] ?? u.role, u.department_name].filter(Boolean).join(' · ');
});

async function signOut(): Promise<void> {
  auth.logout();
  await navigateTo('/login');
}
</script>

<style scoped>
.app-bar {
  font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
}

.app-bar--dark {
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}

.app-brand {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  color: inherit;
  font-size: 1.125rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  text-decoration: none;
}

.app-brand__mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: color-mix(in srgb, currentColor 16%, transparent);
}

.app-brand__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-brand:focus-visible {
  border-radius: 8px;
  outline: 2px solid currentColor;
  outline-offset: 4px;
}

.app-nav {
  gap: 4px;
  margin-right: 8px;
}

/* the bar draws its own hover and current-page backgrounds; Vuetify's overlay would stack on them */
.app-nav__item {
  min-height: 44px;
  border-radius: 8px;
  font-size: 0.9375rem;
  font-weight: 500;
  letter-spacing: normal;
  text-indent: 0;
  text-transform: none;
}

.app-nav__item :deep(.v-btn__overlay) {
  opacity: 0 !important;
}

.app-nav__item:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
}

.app-nav__item[aria-current="page"] {
  background: color-mix(in srgb, currentColor 16%, transparent);
  font-weight: 700;
}

.app-nav__item:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

.app-account {
  gap: 8px;
  padding-inline: 8px 12px;
}

.app-account__avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: color-mix(in srgb, currentColor 20%, transparent);
  font-size: 0.875rem;
  font-weight: 700;
}

.app-account__avatar--menu {
  margin-right: 12px;
  background: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
}

.app-account :deep(.v-btn__content) {
  gap: 8px;
}

@media (max-width: 599.98px) {
  .app-account__name {
    display: none;
  }
}
</style>
