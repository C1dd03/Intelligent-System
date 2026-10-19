<!--
  Administration (super administrator): office admin accounts, the read-only routing reference, and datasets (step 6).
  The super administrator creates office admins, each linked to an office, and changes or deactivates existing accounts;
  super administrator accounts are handled with the command-line tool; complainants need no account. The backend enforces
  this; the page only offers what the signed-in role may do.
-->
<template>
  <div>
    <h1 class="text-h5 mb-4">Administration</h1>
    <v-tabs v-model="tab" class="mb-4">
      <v-tab value="users">Users</v-tab>
      <v-tab value="routing">Departments &amp; routing</v-tab>
      <v-tab value="datasets" data-testid="tab-datasets">Datasets</v-tab>
    </v-tabs>

    <v-window v-model="tab">
      <v-window-item value="users">
        <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-3">
          <span class="text-caption text-medium-emphasis" data-testid="users-note">
            Users are never deleted; deactivate them instead. You cannot change your own role or deactivate yourself. An office admin works
            the complaints of their office: approves, forwards to another office, or rejects them. {{ scopeNote }}
          </span>
          <div class="d-flex ga-2">
            <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" @click="loadUsers">Refresh</v-btn>
            <v-btn color="primary" variant="flat" :prepend-icon="mdiAccountPlusOutline" data-testid="open-create" @click="openCreate">Create office admin</v-btn>
          </div>
        </div>
        <ApiErrorAlert :error="listError" />
        <v-card variant="outlined" class="table-scroll">
          <v-table density="compact">
            <thead>
              <tr><th scope="col">Username</th><th scope="col">Display name</th><th scope="col">Role</th><th scope="col">Office</th><th scope="col">Active</th><th scope="col">Has password</th><th scope="col">Created</th><th scope="col">Actions</th></tr>
            </thead>
            <tbody>
              <tr v-for="u in users" :key="u.user_id" :data-testid="`user-row-${u.username}`">
                <td class="mono">{{ u.username }}</td>
                <td>{{ u.display_name }}</td>
                <td><v-chip size="small" variant="tonal" :data-testid="`role-${u.username}`">{{ roleLabel(u.role) }}</v-chip></td>
                <td :data-testid="`department-${u.username}`">{{ departmentLabel(u) }}</td>
                <td>{{ u.is_active ? 'active' : 'inactive' }}</td>
                <td>{{ u.has_password ? 'yes' : 'no' }}</td>
                <td class="text-no-wrap"><LocalTime :iso="u.created_at_utc" /></td>
                <td class="text-no-wrap">
                  <template v-if="!rowProblem(u)">
                    <v-btn size="small" variant="text" :data-testid="`edit-${u.username}`" @click="openEdit(u)">Edit</v-btn>
                    <v-btn size="small" variant="text" :data-testid="`reset-${u.username}`" @click="openReset(u)">Reset password</v-btn>
                  </template>
                  <span v-else class="text-caption text-medium-emphasis" :data-testid="`not-manageable-${u.username}`">{{ rowProblem(u) }}</span>
                </td>
              </tr>
            </tbody>
          </v-table>
        </v-card>
      </v-window-item>

      <v-window-item value="routing">
        <p class="text-caption text-medium-emphasis mb-3">The routing table is read-only; it is generated from the ML repository's routing configuration.</p>
        <v-row>
          <v-col cols="12" md="6">
            <v-card variant="outlined" class="table-scroll">
              <v-card-title class="text-subtitle-1">Departments</v-card-title>
              <v-table density="compact">
                <thead><tr><th scope="col">Department</th><th scope="col">Contact</th><th scope="col">Fallback</th></tr></thead>
                <tbody>
                  <tr v-for="d in departments" :key="d.name"><td>{{ d.name }}</td><td class="mono">{{ d.contact_email }}</td><td>{{ d.is_fallback ? 'yes (manual review)' : '' }}</td></tr>
                </tbody>
              </v-table>
            </v-card>
          </v-col>
          <v-col cols="12" md="6">
            <v-card variant="outlined" class="table-scroll">
              <v-card-title class="text-subtitle-1">Category → department</v-card-title>
              <v-table density="compact">
                <thead><tr><th scope="col">Category</th><th scope="col">Department</th></tr></thead>
                <tbody>
                  <tr v-for="c in categories" :key="c.category"><td>{{ c.category }}</td><td>{{ c.department }}</td></tr>
                </tbody>
              </v-table>
            </v-card>
          </v-col>
        </v-row>
      </v-window-item>

      <v-window-item value="datasets">
        <DatasetsPanel v-if="tab === 'datasets'" />
      </v-window-item>
    </v-window>

    <!-- create -->
    <v-dialog v-model="createOpen" max-width="520">
      <v-card>
        <v-card-title>Create office admin</v-card-title>
        <v-card-text>
          <form id="create-user-form" @submit.prevent="create">
            <ApiErrorAlert :error="dialogError" />
            <v-text-field v-model="form.username" label="Username" autocomplete="off" :error-messages="problems.username ?? []" data-testid="create-username" />
            <v-text-field v-model="form.display_name" label="Display name" :error-messages="problems.display_name ?? []" data-testid="create-display-name" />
            <v-select v-model="form.role" :items="roleItems(grantableRoles(auth.role))" label="Role" data-testid="create-role" />
            <v-select
              v-if="form.role === 'reviewer'"
              v-model="form.department_name"
              :items="departmentItems"
              label="Office (required)"
              hint="The office admin works this office's complaints: approves, forwards or rejects them."
              persistent-hint
              data-testid="create-department"
            />
            <v-text-field v-model="form.password" label="Initial password" type="password" autocomplete="new-password" :error-messages="problems.password ?? []" data-testid="create-password" />
          </form>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="createOpen = false">Cancel</v-btn>
          <v-btn type="submit" form="create-user-form" color="primary" variant="flat" :disabled="!createValid || busy" :loading="busy" data-testid="create-submit">Create</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- edit -->
    <v-dialog v-model="editOpen" max-width="520">
      <v-card v-if="editing">
        <v-card-title>Edit {{ editing.username }}</v-card-title>
        <v-card-text>
          <ApiErrorAlert :error="dialogError" />
          <v-text-field v-model="edit.display_name" label="Display name" data-testid="edit-display-name" />
          <v-select v-model="edit.role" :items="editRoleItems" label="Role" :disabled="isSelf" data-testid="edit-role" />
          <v-select
            v-if="edit.role === 'reviewer'"
            v-model="edit.department_name"
            :items="departmentItems"
            label="Office (required)"
            hint="The office whose complaints this office admin works."
            persistent-hint
            data-testid="edit-department"
          />
          <p v-else-if="editing.department_name" class="text-caption text-medium-emphasis" data-testid="department-cleared-note">Changing the role away from reviewer removes the department.</p>
          <v-switch v-model="edit.is_active" label="Active" :disabled="isSelf" color="primary" hide-details data-testid="edit-active" />
          <p v-if="isSelf" class="text-caption text-medium-emphasis mt-2" data-testid="self-note">You cannot change your own role or deactivate yourself.</p>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="editOpen = false">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :disabled="busy" :loading="busy" data-testid="edit-save" @click="saveEdit">Save</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- reset -->
    <v-dialog v-model="resetOpen" max-width="480">
      <v-card v-if="editing">
        <v-card-title>Reset password for {{ editing.username }}</v-card-title>
        <v-card-text>
          <ApiErrorAlert :error="dialogError" />
          <v-text-field v-model="newPassword" label="New password" type="password" autocomplete="new-password" :error-messages="resetProblem ? [resetProblem] : []" data-testid="reset-password" />
          <p class="text-caption text-medium-emphasis">Tokens already issued to this user keep working until they expire (within 8 hours).</p>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="resetOpen = false">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!!resetProblem || !newPassword || busy" :loading="busy" @click="resetPassword">Reset</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack" timeout="4000" color="success">{{ snackText }}</v-snackbar>
  </div>
</template>

<script setup lang="ts">
import { mdiAccountPlusOutline, mdiRefresh } from '@mdi/js';

import type { Role } from '~/utils/policy';
import type { UpdateUser, UserView } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import {
  displayNameProblem, grantableRoles, type ManagedRole, manageProblem, passwordProblem, ROLE_LABELS, usernameProblem,
} from '~/utils/policy';

// the super administrator only
definePageMeta({ access: ['superadmin'], title: 'Administration' });

const api = useApi();
const auth = useAuthStore();
const { categories, departments, load: loadReference } = useCategories();

const tab = ref('users');
const users = ref<UserView[]>([]);
const loading = ref(false);
const busy = ref(false);
const listError = ref<ApiError | null>(null);
const dialogError = ref<ApiError | null>(null);
const snack = ref(false);
const snackText = ref('');

/** The seeded departments, the fallback marked as the triage queue (what the model could not route). */
const departmentItems = computed(() => departments.value.map((d) => ({ title: d.is_fallback ? `${d.name} (triage)` : d.name, value: d.name })));
const departmentLabel = (u: UserView): string => (u.role === 'reviewer' ? u.department_name ?? 'No office (older account)' : '—');

const createOpen = ref(false);
const form = reactive({ username: '', display_name: '', role: 'reviewer' as ManagedRole, password: '', department_name: null as string | null });
const problems = computed(() => ({
  username: form.username ? usernameProblem(form.username) : null,
  display_name: form.display_name ? displayNameProblem(form.display_name) : null,
  password: form.password ? passwordProblem(form.password, form.username) : null,
}));
const createValid = computed(() =>
  !!form.username && !!form.display_name && !!form.password && !!form.department_name
  && !problems.value.username && !problems.value.display_name && !problems.value.password);

const editOpen = ref(false);
const resetOpen = ref(false);
const editing = ref<UserView | null>(null);
const edit = reactive({ display_name: '', role: 'reviewer' as Role, is_active: true, department_name: null as string | null });
const isSelf = computed(() => editing.value?.user_id === auth.user?.user_id);

const roleLabel = (role: string): string => ROLE_LABELS[role as Role] ?? role;
const roleItems = (roles: Role[]) => roles.map((r) => ({ title: ROLE_LABELS[r], value: r }));
/** The roles this actor may give; the account's current role is listed too (own account, or an older administrator or public-user account). */
const editRoleItems = computed(() => {
  const roles: Role[] = grantableRoles(auth.role);
  const current = editing.value?.role as Role | undefined;
  return roleItems(current && !roles.includes(current) ? [...roles, current] : roles);
});
/** Why this row's account cannot be changed here; null when it can (one's own account always can). */
const rowProblem = (u: UserView): string | null => (u.user_id === auth.user?.user_id ? null : manageProblem(auth.role, u.role as Role));
const scopeNote = 'Super administrator accounts are created and reset with the command-line tool. Older administrator and public-user '
  + 'accounts can be deactivated or turned into office admins. Public users need no account: anyone can submit a complaint without signing in.';
const newPassword = ref('');
const resetProblem = computed(() => (newPassword.value && editing.value ? passwordProblem(newPassword.value, editing.value.username) : null));

const fail = (e: unknown, fallback: string): ApiError => (isApiError(e) ? e : { status: 0, messages: [fallback] });
function notify(text: string): void { snackText.value = text; snack.value = true; }

async function loadUsers(): Promise<void> {
  loading.value = true;
  listError.value = null;
  try {
    users.value = await api.listUsers();
  } catch (e) {
    listError.value = fail(e, 'Could not load users.');
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  Object.assign(form, { username: '', display_name: '', role: 'reviewer', password: '', department_name: null });
  dialogError.value = null;
  createOpen.value = true;
}
async function create(): Promise<void> {
  if (!createValid.value) return;
  busy.value = true;
  dialogError.value = null;
  try {
    // an office admin always has an office
    await api.createUser({ ...form });
    createOpen.value = false;
    notify(`Office admin ${form.username} created.`);
    await loadUsers();
  } catch (e) {
    dialogError.value = fail(e, 'Creating the user failed.');
  } finally {
    busy.value = false;
  }
}

function openEdit(u: UserView): void {
  editing.value = u;
  Object.assign(edit, { display_name: u.display_name, role: u.role as Role, is_active: u.is_active, department_name: u.department_name ?? null });
  dialogError.value = null;
  editOpen.value = true;
}
async function saveEdit(): Promise<void> {
  if (!editing.value) return;
  const patch: UpdateUser = {};
  if (edit.display_name !== editing.value.display_name) patch.display_name = edit.display_name;
  // only a grantable role is sent (the select lists the current role too, which is never a change)
  if (!isSelf.value && edit.role !== editing.value.role && edit.role === 'reviewer') patch.role = edit.role;
  if (!isSelf.value && edit.is_active !== editing.value.is_active) patch.is_active = edit.is_active;
  // only an office admin carries an office; becoming one needs one (the backend refuses it otherwise)
  const nextRole = patch.role ?? editing.value.role;
  const department = nextRole === 'reviewer' ? edit.department_name ?? null : null;
  if (nextRole === 'reviewer' && department === null && (patch.role || editing.value.department_name)) {
    dialogError.value = { status: 400, messages: ['An office admin needs an office: choose one.'] };
    return;
  }
  if (nextRole === 'reviewer' && department !== (editing.value.department_name ?? null)) patch.department_name = department;
  if (!Object.keys(patch).length) { editOpen.value = false; return; }
  busy.value = true;
  dialogError.value = null;
  try {
    await api.updateUser(editing.value.user_id, patch);
    editOpen.value = false;
    notify('User updated.');
    await loadUsers();
  } catch (e) {
    dialogError.value = fail(e, 'Updating the user failed.');
  } finally {
    busy.value = false;
  }
}

function openReset(u: UserView): void {
  editing.value = u;
  newPassword.value = '';
  dialogError.value = null;
  resetOpen.value = true;
}
async function resetPassword(): Promise<void> {
  if (!editing.value || resetProblem.value) return;
  busy.value = true;
  dialogError.value = null;
  try {
    await api.resetPassword(editing.value.user_id, { new_password: newPassword.value });
    resetOpen.value = false;
    notify('Password reset.');
    await loadUsers();
  } catch (e) {
    dialogError.value = fail(e, 'Resetting the password failed.');
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadUsers(), loadReference().catch(() => undefined)]);
});
</script>
