<!-- Admin: user management (admin API), the read-only routing reference, and datasets (step 6). -->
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
          <span class="text-caption text-medium-emphasis">Users are never deleted; deactivate them instead. You cannot change your own role or deactivate yourself.</span>
          <div class="d-flex ga-2">
            <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" @click="loadUsers">Refresh</v-btn>
            <v-btn color="primary" variant="flat" :prepend-icon="mdiAccountPlusOutline" data-testid="open-create" @click="openCreate">Create user</v-btn>
          </div>
        </div>
        <ApiErrorAlert :error="listError" />
        <v-card variant="outlined" class="table-scroll">
          <v-table density="compact">
            <thead>
              <tr><th scope="col">Username</th><th scope="col">Display name</th><th scope="col">Role</th><th scope="col">Active</th><th scope="col">Has password</th><th scope="col">Created</th><th scope="col">Actions</th></tr>
            </thead>
            <tbody>
              <tr v-for="u in users" :key="u.user_id" :data-testid="`user-row-${u.username}`">
                <td class="mono">{{ u.username }}</td>
                <td>{{ u.display_name }}</td>
                <td><v-chip size="small" variant="tonal">{{ u.role }}</v-chip></td>
                <td>{{ u.is_active ? 'active' : 'inactive' }}</td>
                <td>{{ u.has_password ? 'yes' : 'no' }}</td>
                <td class="text-no-wrap"><LocalTime :iso="u.created_at_utc" /></td>
                <td class="text-no-wrap">
                  <v-btn size="small" variant="text" :data-testid="`edit-${u.username}`" @click="openEdit(u)">Edit</v-btn>
                  <v-btn size="small" variant="text" @click="openReset(u)">Reset password</v-btn>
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
        <v-card-title>Create user</v-card-title>
        <v-card-text>
          <form id="create-user-form" @submit.prevent="create">
            <ApiErrorAlert :error="dialogError" />
            <v-text-field v-model="form.username" label="Username" autocomplete="off" :error-messages="problems.username ?? []" data-testid="create-username" />
            <v-text-field v-model="form.display_name" label="Display name" :error-messages="problems.display_name ?? []" data-testid="create-display-name" />
            <v-select v-model="form.role" :items="ROLES" label="Role" data-testid="create-role" />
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
          <v-select v-model="edit.role" :items="ROLES" label="Role" :disabled="isSelf" data-testid="edit-role" />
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
import { displayNameProblem, passwordProblem, ROLES, usernameProblem } from '~/utils/policy';

definePageMeta({ access: ['admin'], title: 'Administration' });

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

const createOpen = ref(false);
const form = reactive({ username: '', display_name: '', role: 'reviewer' as Role, password: '' });
const problems = computed(() => ({
  username: form.username ? usernameProblem(form.username) : null,
  display_name: form.display_name ? displayNameProblem(form.display_name) : null,
  password: form.password ? passwordProblem(form.password, form.username) : null,
}));
const createValid = computed(() =>
  !!form.username && !!form.display_name && !!form.password && !problems.value.username && !problems.value.display_name && !problems.value.password);

const editOpen = ref(false);
const resetOpen = ref(false);
const editing = ref<UserView | null>(null);
const edit = reactive({ display_name: '', role: 'reviewer' as Role, is_active: true });
const isSelf = computed(() => editing.value?.user_id === auth.user?.user_id);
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
  Object.assign(form, { username: '', display_name: '', role: 'reviewer', password: '' });
  dialogError.value = null;
  createOpen.value = true;
}
async function create(): Promise<void> {
  if (!createValid.value) return;
  busy.value = true;
  dialogError.value = null;
  try {
    await api.createUser({ ...form });
    createOpen.value = false;
    notify(`User ${form.username} created.`);
    await loadUsers();
  } catch (e) {
    dialogError.value = fail(e, 'Creating the user failed.');
  } finally {
    busy.value = false;
  }
}

function openEdit(u: UserView): void {
  editing.value = u;
  Object.assign(edit, { display_name: u.display_name, role: u.role as Role, is_active: u.is_active });
  dialogError.value = null;
  editOpen.value = true;
}
async function saveEdit(): Promise<void> {
  if (!editing.value) return;
  const patch: UpdateUser = {};
  if (edit.display_name !== editing.value.display_name) patch.display_name = edit.display_name;
  if (!isSelf.value && edit.role !== editing.value.role) patch.role = edit.role;
  if (!isSelf.value && edit.is_active !== editing.value.is_active) patch.is_active = edit.is_active;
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
