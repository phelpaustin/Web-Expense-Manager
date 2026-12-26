// Which day the Dashboard is shown as of. The current year ("Latest") is the live dashboard; a past
// year or month is the dashboard as it stood on the last day of it.

const pad = (n) => String(n).padStart(2, '0')

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// The years to offer: every year that has spending, plus this one, newest first.
export function dashboardYears(monthly, today = new Date()) {
  const years = new Set([today.getFullYear()])
  for (const m of monthly || []) {
    const year = Number(String(m.month).slice(0, 4))
    if (year) years.add(year)
  }
  return [...years].sort((a, b) => b - a)
}

// `month` is 0 for "Latest" (the end of the year), otherwise 1-12. Returns the YYYY-MM-DD day the
// server should show the dashboard as of, or null for the live dashboard.
export function asOfFor(year, month, today = new Date()) {
  const thisYear = today.getFullYear()
  const thisMonth = today.getMonth() + 1
  if (year > thisYear) return null
  if (year === thisYear && (month === 0 || month >= thisMonth)) return null
  const lastMonth = month === 0 ? 12 : month
  const lastDay = new Date(year, lastMonth, 0).getDate()
  return `${year}-${pad(lastMonth)}-${pad(lastDay)}`
}

// "December 2025" / "2025" for the heading of a past view.
export function periodTitle(year, month) {
  return month === 0 ? String(year) : `${MONTH_NAMES[month - 1]} ${year}`
}
