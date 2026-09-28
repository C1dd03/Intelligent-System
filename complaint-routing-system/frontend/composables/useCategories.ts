/**
 * The routing reference data, loaded once per session: the 10 categories with
 * the department each routes to, and the departments (with the fallback).
 * The frontend only DISPLAYS these; the backend decides the department.
 */
import type { CategoryEntry, Department } from '~/types';

const categories = ref<CategoryEntry[]>([]);
const departments = ref<Department[]>([]);
const loaded = ref(false);
let pending: Promise<void> | null = null;

export function useCategories() {
  const api = useApi();

  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return;
    pending ??= (async () => {
      const [c, d] = await Promise.all([api.categories(), api.departments()]);
      categories.value = c;
      departments.value = d;
      loaded.value = true;
    })().finally(() => { pending = null; });
    await pending;
  }

  const departmentFor = (category: string | null | undefined): string | null =>
    categories.value.find((c) => c.category === category)?.department ?? null;

  const fallbackDepartment = computed(() => departments.value.find((d) => d.is_fallback)?.name ?? null);

  return { categories, departments, loaded, load, departmentFor, fallbackDepartment };
}
