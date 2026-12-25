// A small dropdown of checkboxes: tick the categories a chart should include. Everything is ticked by
// default; `excluded` holds the ones the user unticked.
export default function CategoryFilter({ categories, excluded, onChange, label = 'Categories' }) {
  const names = [...new Set((categories || []).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  if (names.length === 0) return null
  const out = new Set(excluded)
  const summary = out.size === 0 ? 'All categories' : `${names.length - names.filter((n) => out.has(n)).length} of ${names.length} categories`

  function toggle(name) {
    const next = new Set(out)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    onChange([...next])
  }

  return (
    <details className="category-filter">
      <summary aria-label={`${label}: ${summary}`}>🏷️ {summary}</summary>
      <div className="category-filter-body">
        <div className="category-filter-actions">
          <button type="button" className="ghost-btn" disabled={out.size === 0} onClick={() => onChange([])}>
            Include all
          </button>
          <button type="button" className="ghost-btn" disabled={out.size === names.length} onClick={() => onChange(names)}>
            Exclude all
          </button>
        </div>
        <div className="category-filter-list">
          {names.map((name) => (
            <label key={name} className="checkbox-label">
              <input type="checkbox" checked={!out.has(name)} onChange={() => toggle(name)} />
              {name}
            </label>
          ))}
        </div>
      </div>
    </details>
  )
}
