// Helpers for the duplicate finder (Insights -> Duplicates). Plain functions, tested on their own.

export const FIELD_OPTIONS = [
  { key: 'date', label: 'Date' },
  { key: 'amount', label: 'Amount' },
  { key: 'shop', label: 'Shop' },
  { key: 'description', label: 'Description' },
  { key: 'category', label: 'Category' },
]
export const DEFAULT_FIELDS = ['date', 'amount', 'shop']

// Turn the picked fields into the `fields` value the server expects, in the display order.
export function fieldsParam(picked) {
  const set = new Set(picked)
  return FIELD_OPTIONS.filter((f) => set.has(f.key)).map((f) => f.key).join(',')
}

// The ids to delete when you keep the first-entered entry of every group.
export function allButFirst(groups) {
  return groups.flatMap((g) => g.entries.slice(1).map((e) => e.id))
}

// How many groups have every one of their entries selected (nothing would be left of them).
export function emptiedGroups(groups, selected) {
  return groups.filter((g) => g.entries.length > 0 && g.entries.every((e) => selected.has(e.id))).length
}

// The wording of the confirmation before a delete.
export function deleteConfirmText(count, emptied) {
  const base = `Delete ${count} ${count === 1 ? 'entry' : 'entries'}? This can't be undone.`
  if (!emptied) return base
  return `${base}\n\nIn ${emptied} ${emptied === 1 ? 'group' : 'groups'} you selected every entry, so none would be left.`
}
