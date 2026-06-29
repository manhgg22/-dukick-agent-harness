// Small utilities shared across packages.

let counter = 0;

/** Compact id for MVP: time-based + process counter. Unique within a single
 *  process run, which is enough for the harness (single-user, max 1 task). */
export function genId(prefix = ''): string {
  counter = (counter + 1) % 1_000_000;
  const id = `${Date.now().toString(36)}-${counter.toString(36).padStart(3, '0')}`;
  return prefix ? `${prefix}_${id}` : id;
}

export function slugify(input: string, max = 40): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
}

export function nowIso(): string {
  return new Date().toISOString();
}