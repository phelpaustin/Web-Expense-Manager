import { MONTH_NAMES, asOfFor, dashboardYears } from '../dashboardPeriod.js'

// Year and month menus for the Dashboard. Latest is the live dashboard; anything earlier shows the
// dashboard as it stood at the end of that year or month.
export default function DashboardPeriodPicker({ monthly, year, month, onChange, today = new Date() }) {
  const years = dashboardYears(monthly, today)
  const thisYear = today.getFullYear()
  const viewingPast = asOfFor(year, month, today) !== null

  function pickYear(next) {
    onChange({ year: next, month: 0 })
  }

  return (
    <div className="dashboard-period" role="group" aria-label="Dashboard period">
      <label>
        Year
        <select aria-label="Year" value={year} onChange={(e) => pickYear(Number(e.target.value))}>
          {years.map((y) => (
            <option key={y} value={y}>{y === thisYear ? `${y} (current)` : y}</option>
          ))}
        </select>
      </label>
      <label>
        Month
        <select aria-label="Month" value={month} onChange={(e) => onChange({ year, month: Number(e.target.value) })}>
          <option value={0}>{year === thisYear ? 'Latest' : 'Whole year'}</option>
          {MONTH_NAMES.map((name, i) => (
            <option key={name} value={i + 1} disabled={year === thisYear && i + 1 > today.getMonth() + 1}>{name}</option>
          ))}
        </select>
      </label>
      {viewingPast && (
        <button type="button" className="ghost-btn" onClick={() => onChange({ year: thisYear, month: 0 })}>
          Back to latest
        </button>
      )}
    </div>
  )
}
