import { useRef, useState } from 'react'
import { money } from '../format.js'
import { fetchDuplicateFinder, bulkDeleteExpenses } from '../api/client.js'
import { DEFAULT_FIELDS, FIELD_OPTIONS, allButFirst, deleteConfirmText, emptiedGroups, fieldsParam } from '../duplicateFinder.js'

const text = (value) => (value && String(value).trim()) || '—'

// What the entries of a group have in common, in the order of the picked fields.
function groupTitle(group, fields) {
  const m = group.matched || {}
  return fields
    .map((f) => {
      if (f === 'amount') return money(m.amount, m.currency)
      if (f === 'date') return m.date
      return text(m[f])
    })
    .join(' · ')
}

// Insights -> Duplicates: pick which fields must match exactly (date, amount, shop, description, category),
// see the entries that do, and delete the ones that are extra copies. Nothing is changed by searching.
export default function DuplicateFinder({ scope, spaceIds, onChanged }) {
  const [fields, setFields] = useState(DEFAULT_FIELDS)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [ignoreReceipt, setIgnoreReceipt] = useState(true)
  const [result, setResult] = useState(null)
  const [selected, setSelected] = useState(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const latest = useRef(0)

  const groups = result ? result.groups : []
  const usedFields = result ? result.fields : fields

  function toggleField(key) {
    setFields((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]))
  }

  async function search() {
    const request = ++latest.current
    setBusy(true)
    setError(null)
    try {
      const found = await fetchDuplicateFinder({
        fields: fieldsParam(fields), dateFrom, dateTo, ignoreSameReceipt: ignoreReceipt, scope, spaceIds,
      })
      if (request !== latest.current) return null
      setResult(found)
      setSelected(new Set())
      return found
    } catch (err) {
      if (request === latest.current) setError(err.message)
      return null
    } finally {
      if (request === latest.current) setBusy(false)
    }
  }

  function toggleEntry(id) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectAllButFirstIn(group) {
    setSelected((current) => {
      const next = new Set(current)
      group.entries.forEach((e, i) => (i === 0 ? next.delete(e.id) : next.add(e.id)))
      return next
    })
  }

  async function deleteSelected() {
    const ids = [...selected]
    if (ids.length === 0) return
    if (!window.confirm(deleteConfirmText(ids.length, emptiedGroups(groups, selected)))) return
    setBusy(true)
    setError(null)
    try {
      const done = await bulkDeleteExpenses(ids)
      setNotice(`Deleted ${done.deleted} ${done.deleted === 1 ? 'entry' : 'entries'}${done.skipped ? ` (${done.skipped} could not be deleted)` : ''}.`)
      if (onChanged) await onChanged()
      await search()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <section className="panel duplicate-finder">
      <h2>🔍 Find duplicate entries</h2>
      <p className="muted-note">
        Pick which values must be exactly the same. Entries that match on every picked field are listed together, and you
        choose which ones to delete. Searching changes nothing.
      </p>

      <fieldset className="duplicate-fields">
        <legend>Entries must match on</legend>
        {FIELD_OPTIONS.map((f) => (
          <label key={f.key} className="checkbox-label">
            <input type="checkbox" checked={fields.includes(f.key)} onChange={() => toggleField(f.key)} />
            {f.label}
          </label>
        ))}
      </fieldset>

      <div className="duplicate-options">
        <label>
          From
          <input type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={ignoreReceipt} onChange={(e) => setIgnoreReceipt(e.target.checked)} />
          Ignore identical items on the same receipt
        </label>
        <button type="button" onClick={search} disabled={busy || fields.length === 0}>
          {busy && !result ? 'Searching…' : 'Find duplicates'}
        </button>
      </div>
      {fields.length === 0 && <p className="muted-note">Pick at least one field.</p>}
      <p className="muted-note">Amounts are compared in each entry&apos;s own currency. Entries with an empty shop, description or category are not compared on that field.</p>

      {error && <div className="auth-error" role="alert">{error}</div>}
      {notice && <div className="ok-note" role="status">{notice}</div>}

      {result && (
        <>
          <p className="duplicate-summary" data-testid="duplicate-summary">
            {result.group_count === 0
              ? 'No duplicates found for these fields.'
              : `${result.group_count} ${result.group_count === 1 ? 'group' : 'groups'} of matching entries (${result.entry_count} entries).`}
            {result.truncated && ` Showing the newest ${groups.length} groups; delete some and search again to see the rest.`}
            {!result.searched_everything && ' Only the first 50,000 entries were searched; narrow the dates to search the rest.'}
          </p>

          {groups.length > 0 && (
            <div className="duplicate-toolbar">
              <button type="button" className="ghost-btn" onClick={() => setSelected(new Set(allButFirst(groups)))}>
                Select all but the first of each group
              </button>
              <button type="button" className="ghost-btn" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
                Clear selection
              </button>
              <button type="button" className="danger-btn" disabled={busy || selected.size === 0} onClick={deleteSelected}>
                Delete selected ({selected.size})
              </button>
            </div>
          )}

          {groups.map((group, index) => (
            <div key={`${index}-${group.entries[0].id}`} className="duplicate-group" role="group" aria-label={groupTitle(group, usedFields)}>
              <div className="duplicate-group-head">
                <strong>{groupTitle(group, usedFields)}</strong>
                <span className="muted-note">{group.entries.length} entries</span>
                <button type="button" className="ghost-btn" onClick={() => selectAllButFirstIn(group)}>
                  Select all but the first
                </button>
              </div>
              <table>
                <thead>
                  <tr>
                    <th aria-label="Select" />
                    <th>Date</th>
                    <th>Shop</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th className="num">Amount</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {group.entries.map((e, i) => (
                    <tr key={e.id} className={selected.has(e.id) ? 'selected-row' : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Delete ${text(e.description)} on ${e.date} (entry ${e.id})`}
                          checked={selected.has(e.id)}
                          onChange={() => toggleEntry(e.id)}
                        />
                      </td>
                      <td>{e.date}</td>
                      <td>{text(e.shop)}</td>
                      <td>{text(e.description)}</td>
                      <td>{text(e.category)}</td>
                      <td className="num">{money(e.amount, e.currency)}</td>
                      <td className="muted-note">
                        {[i === 0 ? 'entered first' : null, e.source_bill_id ? 'on a receipt' : null, e.recurring ? 'recurring' : null]
                          .filter(Boolean)
                          .join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
