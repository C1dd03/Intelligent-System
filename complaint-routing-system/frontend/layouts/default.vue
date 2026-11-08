<!-- App shell: app bar with the system name, navigation filtered by role, user menu. -->
<template>
  <v-app>
    <v-app-bar color="primary" density="comfortable" flat>
      <v-app-bar-title>
        <NuxtLink to="/" class="text-white text-decoration-none">Complaint Routing System</NuxtLink>
      </v-app-bar-title>
      <nav aria-label="Main" class="d-none d-md-flex ga-1 mr-2">
        <v-btn v-for="item in navItems" :key="item.to" :to="item.to" variant="text" color="white" :prepend-icon="item.icon">{{ item.label }}</v-btn>
      </nav>
      <v-menu v-if="auth.isLoggedIn && auth.user">
        <template #activator="{ props: menuProps }">
          <v-btn v-bind="menuProps" variant="text" color="white" :prepend-icon="mdiAccountCircleOutline" aria-label="User menu">
            {{ auth.user.display_name }}
          </v-btn>
        </template>
        <v-list density="compact" min-width="220">
          <v-list-item :title="auth.user.display_name" :subtitle="userSubtitle" data-testid="user-subtitle" />
          <v-divider />
          <v-list-item to="/account/password" :prepend-icon="mdiKeyOutline" title="Change password" />
          <v-list-item :prepend-icon="mdiLogout" title="Sign out" @click="signOut" />
        </v-list>
      </v-menu>
      <v-btn v-else to="/login" variant="text" color="white" :prepend-icon="mdiLogin">Sign in</v-btn>
      <v-app-bar-nav-icon class="d-md-none" aria-label="Open navigation" @click="drawer = !drawer" />
    </v-app-bar>

    <v-navigation-drawer v-model="drawer" temporary location="right" class="d-md-none">
      <v-list nav>
        <v-list-item v-for="item in navItems" :key="item.to" :to="item.to" :prepend-icon="item.icon" :title="item.label" @click="drawer = false" />
      </v-list>
    </v-navigation-drawer>

    <v-main>
      <v-container class="py-6" style="max-width: 1100px">
        <slot />
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import {
  mdiAccountCircleOutline, mdiChartBoxOutline, mdiClipboardCheckOutline, mdiCogOutline, mdiHistory, mdiKeyOutline, mdiLogin, mdiLogout,
  mdiMessagePlusOutline, mdiShieldSearch,
} from '@mdi/js';

import { isOfficeRole, isSuperadmin, type Role, ROLE_LABELS } from '~/utils/policy';

const auth = useAuthStore();
const drawer = ref(false);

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
