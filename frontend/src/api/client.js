// Thin wrappers around the backend REST API.
// The /api prefix is proxied to FastAPI by Vite during development.
// In production, set VITE_API_URL to the deployed backend URL (e.g. https://api.example.com).

const API_BASE = import.meta.env.VITE_API_URL || ''

const TOKEN_KEY = 'expense_token'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token)
}

// Lets the UI react when the server rejects the session mid-use (token expired,
// or revoked by a logout on another device). Returns an unsubscribe function.
const sessionExpiredListeners = new Set()
export function onSessionExpired(listener) {
  sessionExpiredListeners.add(listener)
  return () => sessionExpiredListeners.delete(listener)
}

export async function logout() {
  const token = getToken()
  localStorage.removeItem(TOKEN_KEY)
  if (!token) return
  try {
    await fetch(`${API_BASE}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })
  } catch {
    // The local token is already cleared; the server may be unreachable.
  }
}

// FastAPI returns `detail` as a string for HTTPException but as a list of
// {loc, msg} objects for 422 validation errors; turn either into readable text.
function errorMessage(data, fallback) {
  const detail = data && data.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length) {
    return detail
      .map((d) => {
        const field = Array.isArray(d.loc) ? d.loc.filter((p) => p !== 'body').join('.') : ''
        const msg = String(d.msg || '').replace(/^Value error, /, '')
        return field ? `${field}: ${msg}` : msg
      })
      .join('; ')
  }
  return fallback
}

// Errors carry the HTTP status so callers can tell "session rejected" (401) from
// "server unavailable" (5xx) or "unreachable" (a fetch TypeError, no status).
function requestError(message, status) {
  const err = new Error(message)
  err.status = status
  return err
}

// Central fetch wrapper: attaches the auth header and normalizes errors.
async function request(path, options = {}) {
  const token = getToken()
  const headers = { ...(options.headers || {}) }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers })

  // A 401 on a request that carried our token means the session is over. (A 401 on
  // a request without a token, e.g. a public endpoint, is just an ordinary error.)
  if (res.status === 401 && token) {
    // Many requests fire at once, so the first 401 does the work. If the stored token
    // is no longer the one this request sent, it was already cleared, or the user has
    // signed in again since; leave that newer session alone. The server already
    // rejected this token, so there is nothing to revoke: don't call /auth/logout.
    if (getToken() === token) {
      localStorage.removeItem(TOKEN_KEY)
      sessionExpiredListeners.forEach((listener) => listener())
    }
    throw requestError('Session expired — please log in again.', 401)
  }
  if (!res.ok) {
    let message = 'Request failed'
    try {
      const data = await res.json()
      message = errorMessage(data, message)
    } catch {
      // ignore non-JSON error bodies
    }
    throw requestError(message, res.status)
  }
  if (res.status === 204) return null
  return res.json()
}

// ── Auth ──────────────────────────────────────────────
export async function login(email, password) {
  // OAuth2 password flow expects form-encoded username/password.
  const body = new URLSearchParams({ username: email, password })
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) {
    let message = 'Incorrect email or password'
    try {
      const data = await res.json()
      if (typeof data.detail === 'string') message = data.detail
    } catch {
      // Keep the generic message for non-JSON responses.
    }
    throw new Error(message)
  }
  const data = await res.json()
  setToken(data.access_token)
  return data
}

export async function register(email) {
  const res = await fetch(`${API_BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (!res.ok) {
    let message = 'Registration failed'
    try {
      const data = await res.json()
      if (typeof data.detail === 'string') message = data.detail
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  return res.json()
}

export function resendVerification(email) {
  return request('/api/auth/resend-verification', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
}

export function verifyEmail(token, name, new_password) {
  return request('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, name, new_password }),
  })
}

export async function googleLogin(credential) {
  const res = await fetch(`${API_BASE}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  })
  if (!res.ok) {
    let message = 'Google sign-in failed'
    try {
      const data = await res.json()
      if (typeof data.detail === 'string') message = data.detail
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  const data = await res.json()
  setToken(data.access_token)
  return data
}

export function fetchMe() {
  return request('/api/auth/me')
}

export function forgotPassword(email) {
  return request('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
}

export function resetPassword(token, new_password) {
  return request('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, new_password }),
  })
}

// Confirm with the account password, or ({ googleCredential }) with a fresh Google sign-in for
// accounts that signed up with Google.
export function deleteAccount(confirmation) {
  const body = typeof confirmation === 'string' ? { password: confirmation } : { google_credential: confirmation.googleCredential }
  return request('/api/auth/delete-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ── Data ──────────────────────────────────────────────
// filters: { scope, search, category, shop, date_from, date_to, page, page_size }
// Returns { items, total, page, page_size }.
export function fetchExpenses(filters = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (Array.isArray(value)) value.forEach((v) => params.append(key, v)) // e.g. exclude_category, once per name
    else if (value !== undefined && value !== null && value !== '') params.set(key, value)
  }
  const qs = params.toString()
  return request(`/api/expenses${qs ? `?${qs}` : ''}`)
}

// spaceIds (array of 'personal' | group id) selects a combined view across several
// Expense Spaces and takes priority over scope when given.
function scopeQuery(scope, spaceIds) {
  if (spaceIds && spaceIds.length > 0) {
    return `?space_ids=${encodeURIComponent(spaceIds.join(','))}`
  }
  return scope && scope !== 'all' ? `?scope=${encodeURIComponent(scope)}` : ''
}

// Everything the dashboard shows in ONE request (summary, trends, categories, budget status,
// metrics, period status and, unless includeAlerts is false, alerts). The server loads and
// converts the expenses once instead of once per endpoint. Returns
// { summary, trends, categories, budgets, metrics, period_status, alerts }.
// With asOf (YYYY-MM-DD, a past day) it is the dashboard as it stood then, without alerts.
export function fetchDashboard(scope, spaceIds, { includeAlerts = true, asOf = null } = {}) {
  const query = scopeQuery(scope, spaceIds)
  const extra = [includeAlerts ? '' : 'include_alerts=false', asOf ? `as_of=${encodeURIComponent(asOf)}` : ''].filter(Boolean).join('&')
  const joined = [query.replace(/^\?/, ''), extra].filter(Boolean).join('&')
  return request(`/api/dashboard${joined ? `?${joined}` : ''}`)
}

// The Overview spending trend and cash flow with some categories left out (income is never filtered).
// Returns { trends, cash_flow }.
export function fetchOverviewCharts({ exclude = [], scope, spaceIds } = {}) {
  const parts = [scopeQuery(scope, spaceIds).replace(/^\?/, '')]
  exclude.forEach((name) => parts.push(`exclude=${encodeURIComponent(name)}`))
  const joined = parts.filter(Boolean).join('&')
  return request(`/api/analytics/overview-charts${joined ? `?${joined}` : ''}`)
}

// What explains the change in spending versus the month before. `month` is 'YYYY-MM'; leave it
// out for the last finished month.
export function fetchCategoryChange({ month, scope, spaceIds } = {}) {
  const query = scopeQuery(scope, spaceIds)
  const extra = month ? `month=${encodeURIComponent(month)}` : ''
  const joined = [query.replace(/^\?/, ''), extra].filter(Boolean).join('&')
  return request(`/api/analytics/category-change${joined ? `?${joined}` : ''}`)
}

// A month against last month, the same month last year and the 3-month average. The server picks the
// last finished month when `month` is left out.
export function fetchPeriodCompare({ month, scope, spaceIds } = {}) {
  const query = scopeQuery(scope, spaceIds)
  const extra = month ? `month=${encodeURIComponent(month)}` : ''
  const joined = [query.replace(/^\?/, ''), extra].filter(Boolean).join('&')
  return request(`/api/analytics/compare${joined ? `?${joined}` : ''}`)
}

// The categories and shops that rose most, fell most or are new against the month before.
export function fetchMovers({ month, scope, spaceIds } = {}) {
  const query = scopeQuery(scope, spaceIds)
  const extra = month ? `month=${encodeURIComponent(month)}` : ''
  const joined = [query.replace(/^\?/, ''), extra].filter(Boolean).join('&')
  return request(`/api/analytics/movers${joined ? `?${joined}` : ''}`)
}

// What the recurring payments cost per month and per year, with next due dates and price rises.
export function fetchRecurringCosts() {
  return request('/api/analytics/recurring-costs')
}

// Items where a shop you use less is cheaper than your usual one. `months` 0 = all time.
export function fetchCheapestShops({ months } = {}) {
  return request(`/api/analytics/price-trends/cheapest-shops${months != null ? `?months=${encodeURIComponent(months)}` : ''}`)
}

// Items that went up in price at the shop they were bought at, within the last `recentDays` days.
export function fetchPriceRises({ recentDays } = {}) {
  return request(`/api/analytics/price-trends/rises${recentDays != null ? `?recent_days=${encodeURIComponent(recentDays)}` : ''}`)
}

// Recent expenses far above the usual for their category, and entries that look entered twice.
export function fetchUnusual({ scope, spaceIds } = {}) {
  return request(`/api/analytics/unusual${scopeQuery(scope, spaceIds)}`)
}

// "These entries are not a duplicate": hide that group from the duplicates list until another look-alike appears.
export function dismissExpenseDuplicate({ key, day, count }) {
  return request('/api/analytics/duplicates/dismiss', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, day, count }),
  })
}

export function undoDismissExpenseDuplicate(key) {
  return request(`/api/analytics/duplicates/dismiss/${encodeURIComponent(key)}`, { method: 'DELETE' })
}

// Average spending per calendar day for each weekday and each part of the month, over `months` months.
export function fetchPatterns({ months, scope, spaceIds } = {}) {
  const query = scopeQuery(scope, spaceIds)
  const joined = [query.replace(/^\?/, ''), months != null ? `months=${encodeURIComponent(months)}` : ''].filter(Boolean).join('&')
  return request(`/api/analytics/patterns${joined ? `?${joined}` : ''}`)
}

// Who paid for how much in the selected shared spaces. dateFrom / dateTo are YYYY-MM-DD, both optional.
export function fetchMembers({ dateFrom, dateTo, scope, spaceIds } = {}) {
  const query = scopeQuery(scope, spaceIds).replace(/^\?/, '')
  const parts = [query]
  if (dateFrom) parts.push(`date_from=${encodeURIComponent(dateFrom)}`)
  if (dateTo) parts.push(`date_to=${encodeURIComponent(dateTo)}`)
  const joined = parts.filter(Boolean).join('&')
  return request(`/api/analytics/members${joined ? `?${joined}` : ''}`)
}

// Entries with exactly the same values in the picked fields (comma-separated: date, amount, shop, description, category).
export function fetchDuplicateFinder({ fields, dateFrom, dateTo, ignoreSameReceipt = true, scope, spaceIds } = {}) {
  const parts = [scopeQuery(scope, spaceIds).replace(/^\?/, ''), `fields=${encodeURIComponent(fields || '')}`]
  if (dateFrom) parts.push(`date_from=${encodeURIComponent(dateFrom)}`)
  if (dateTo) parts.push(`date_to=${encodeURIComponent(dateTo)}`)
  parts.push(`ignore_same_receipt=${ignoreSameReceipt ? 'true' : 'false'}`)
  return request(`/api/analytics/duplicate-finder?${parts.filter(Boolean).join('&')}`)
}

// Delete several expenses at once (the extra copies found by the duplicate finder).
export function bulkDeleteExpenses(ids) {
  return request('/api/expenses/bulk-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
}

// Forecast of this month's baseline spending, with a range and a backtest.
export function fetchForecast({ scope, spaceIds } = {}) {
  return request(`/api/analytics/forecast${scopeQuery(scope, spaceIds)}`)
}

// Month by month: how much spending is committed (recurring), everyday, or a one-off.
export function fetchSpendingMix({ months = 12, scope, spaceIds } = {}) {
  const query = scopeQuery(scope, spaceIds)
  const joined = [query.replace(/^\?/, ''), `months=${encodeURIComponent(months)}`].filter(Boolean).join('&')
  return request(`/api/analytics/spending-mix?${joined}`)
}

export function fetchBudgetConfig() {
  return request('/api/budgets/config')
}

// excludedCategories: the categories left out of the overall budget; leave it out to keep the saved list.
export function setBudgetConfig(period, rollover, excludedCategories) {
  const body = { period, rollover }
  if (Array.isArray(excludedCategories)) body.excluded_categories = excludedCategories
  return request('/api/budgets/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function createExpense(expense) {
  return request('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(expense),
  })
}

// With billId the items itemise that bill: it becomes "itemised" and any single
// total-only expense it had is replaced by the items (server-side, in one step).
// With replace the bill is already itemised and these items replace its current ones (re-itemise).
// With asBill the items are one bill from "Add by bill": its bill record is made right away.
export function createExpensesBulk(items, billId, { replace, asBill } = {}) {
  return request('/api/expenses/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, bill_id: billId ?? undefined, replace: replace || undefined, as_bill: asBill || undefined }),
  })
}

export function updateExpense(id, changes) {
  return request(`/api/expenses/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  })
}

// Copy many expenses into a space: { ids, group_id } or { filters, group_id }. Resolves to { copied, skipped }.
export function bulkCopyExpenses(body) {
  return request('/api/expenses/bulk-copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// Apply the same changes to many expenses: { ids, changes } or { filters, changes }.
export function bulkUpdateExpenses(body) {
  return request('/api/expenses/bulk-update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// Put back what a bulk update replaced: the `previous` list it answered with.
export function bulkRestoreExpenses(items) {
  return request('/api/expenses/bulk-restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  })
}

export function deleteExpense(id) {
  return request(`/api/expenses/${id}`, { method: 'DELETE' })
}

export function setBudget(category, amount, currency) {
  return request('/api/budgets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    // currency omitted -> the server uses the currency budgets are currently shown in
    body: JSON.stringify({ category, amount, currency: currency || undefined }),
  })
}

export function deleteBudget(category) {
  return request(`/api/budgets/${encodeURIComponent(category)}`, { method: 'DELETE' })
}

export function fetchIncome() {
  return request('/api/income')
}

export function fetchIncomeSummary() {
  return request('/api/income/summary')
}

export function createIncome(entry) {
  return request('/api/income', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })
}

export function updateIncome(id, entry) {
  return request(`/api/income/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })
}

export function deleteIncome(id) {
  return request(`/api/income/${id}`, { method: 'DELETE' })
}

// Repeating charges found in the expenses that are not recurring payments yet.
export function fetchSubscriptions() {
  return request('/api/subscriptions')
}

export function ignoreSubscription(name) {
  return request('/api/subscriptions/ignore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function unignoreSubscription(name) {
  return request('/api/subscriptions/unignore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function fetchRecurring() {
  return request('/api/recurring')
}

export function createRecurring(template) {
  return request('/api/recurring', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(template),
  })
}

export function deleteRecurring(id) {
  return request(`/api/recurring/${id}`, { method: 'DELETE' })
}

export function updateRecurring(id, template) {
  return request(`/api/recurring/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(template),
  })
}

export function backfillRecurring(id, entry) {
  return request(`/api/recurring/${id}/backfill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })
}

export function applyRecurring(id) {
  return request(`/api/recurring/${id}/apply`, { method: 'POST' })
}

export function applyDueRecurring() {
  return request('/api/recurring/apply-due', { method: 'POST' })
}

// ── Bills ──────────────────────────────────────────────────────
// status: pending (to itemise) | total_only | itemised | all. Returns
// { items, total, page, page_size, counts: { pending, total_only, itemised, all } }.
export function fetchBills(filters = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, value)
  }
  return request(`/api/bills?${params.toString()}`)
}

// Files expenses under bills. Listing bills never writes, so when the list says needs_sync the
// page calls this once and reloads.
export function syncBills() {
  return request('/api/bills/sync', { method: 'POST' })
}

// Purchases an older version grouped by date and shop on its own, waiting for the user's decision.
export function fetchLegacyGroups() {
  return request('/api/bills/legacy-groups')
}

// action: 'keep' (accept as an itemised bill) | 'split' (one purchase per expense)
export function resolveLegacyGroups(action, ids) {
  return request('/api/bills/legacy-groups/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ids }),
  })
}

export function fetchBill(id) {
  return request(`/api/bills/${id}`)
}

// The line items an itemised bill currently has, for editing them.
export function fetchBillItems(id) {
  return request(`/api/bills/${id}/items`)
}

// Replace an itemised bill's items with one line for its full amount (back to "total only").
export function revertBillToTotal(id, category) {
  return request(`/api/bills/${id}/revert-to-total`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: category || undefined }),
  })
}

export function createPendingBill(bill) {
  return request('/api/pending-bills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bill),
  })
}

export function deletePendingBill(id) {
  return request(`/api/pending-bills/${id}`, { method: 'DELETE' })
}

export function bulkDeleteBills(ids) {
  return request('/api/bills/bulk-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
}

// Record a bill's whole amount as one expense (it can still be itemised later).
export function recordBillTotal(id, { category, amount } = {}) {
  return request(`/api/bills/${id}/record-total`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: category || undefined, amount: amount || undefined }),
  })
}

export function recordBillTotals(ids, category) {
  return request('/api/bills/record-total', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, category: category || undefined }),
  })
}

export function undoBillTotal(id) {
  return request(`/api/bills/${id}/undo`, { method: 'POST' })
}

// Upload a receipt. Nothing is read from the file: it creates a bill to itemise (or, with
// attachTo, adds the receipt to an existing bill). The server answers
// { result: 'created' | 'attached', bill }.
export function uploadBill(file, { shop = '', amount = '', attachTo } = {}) {
  const body = new FormData()
  body.append('file', file)
  if (shop) body.append('shop', shop)
  if (amount !== '' && amount != null) body.append('amount', amount)
  if (attachTo != null) body.append('attach_to', attachTo)
  return request('/api/pending-bills/upload', { method: 'POST', body })
}

export function dismissDuplicate(billId) {
  return request(`/api/pending-bills/${billId}/dismiss-duplicate`, { method: 'POST' })
}

export function uploadReceipt(billId, file) {
  const body = new FormData()
  body.append('file', file)
  return request(`/api/pending-bills/${billId}/receipt`, { method: 'POST', body })
}

// Opens the attached receipt in a new tab. The tab is opened first, while the click is still being
// handled: browsers (Safari and phones above all) block a window opened after waiting for the download.
export async function viewReceipt(billId) {
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  try {
    const token = getToken()
    const res = await fetch(`${API_BASE}/api/pending-bills/${billId}/receipt`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!res.ok) throw new Error('Could not load receipt')
    const url = URL.createObjectURL(await res.blob())
    if (tab) tab.location.href = url
    else window.open(url, '_blank')
    // The tab has the file by then; keeping the blob around until the page closes would waste memory.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (err) {
    if (tab) tab.close()
    throw err
  }
}

export function deleteReceipt(billId) {
  return request(`/api/pending-bills/${billId}/receipt`, { method: 'DELETE' })
}

export function fetchOptions() {
  return request('/api/options')
}

// Changing the password signs out every other device; the server hands back a token for this one.
export async function changePassword(current_password, new_password) {
  const result = await request('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password, new_password }),
  })
  if (result?.access_token) setToken(result.access_token)
  return result
}

export function addCategory(name) {
  return request('/api/options/category', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function deleteCategory(name) {
  return request(`/api/options/category/${encodeURIComponent(name)}`, { method: 'DELETE' })
}

export function addSubcategory(category, name) {
  return request('/api/options/subcategory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, name }),
  })
}

export function deleteSubcategory(category, name) {
  return request(
    `/api/options/subcategory/${encodeURIComponent(category)}/${encodeURIComponent(name)}`,
    { method: 'DELETE' },
  )
}

export function addUnit(name) {
  return request('/api/options/unit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function deleteUnit(name) {
  return request(`/api/options/unit/${encodeURIComponent(name)}`, { method: 'DELETE' })
}

export function addShop(name) {
  return request('/api/options/shop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function deleteShop(name) {
  return request(`/api/options/shop/${encodeURIComponent(name)}`, { method: 'DELETE' })
}

export function importExpenses(file, currencyOverride) {
  const body = new FormData()
  body.append('file', file)
  if (currencyOverride) body.append('currency_override', currencyOverride)
  // Note: no Content-Type header — the browser sets the multipart boundary.
  return request('/api/expenses/import', { method: 'POST', body })
}

// ── Bank statement import ─────────────────────────────
// Stateless: every step sends the file again with the mapping, so what the preview shows is exactly
// what the final step saves.
function statementForm(file, fields = {}) {
  const body = new FormData()
  body.append('file', file)
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      body.append(key, typeof value === 'string' ? value : JSON.stringify(value))
    }
  })
  return body
}

export function analyzeStatement(file, headerRow) {
  return request('/api/import/analyze', { method: 'POST', body: statementForm(file, { header_row: headerRow }) })
}

// saveAs is 'expenses' (each expense row becomes an expense) or 'bills' (each becomes a bill to itemise later).
export function previewStatement(file, mapping, overrides = {}, categories = {}, saveAs = 'expenses') {
  return request('/api/import/preview', { method: 'POST', body: statementForm(file, { mapping, overrides, categories, save_as: saveAs }) })
}

export function commitStatement(file, mapping, overrides = {}, categories = {}, saveAs = 'expenses') {
  return request('/api/import/commit', { method: 'POST', body: statementForm(file, { mapping, overrides, categories, save_as: saveAs }) })
}

export function assistStatement(file, mapping, instruction) {
  return request('/api/import/assist', { method: 'POST', body: statementForm(file, { mapping, instruction }) })
}

export function fetchImportProfiles() {
  return request('/api/import/profiles')
}

export function saveImportProfile(name, signature, mapping) {
  return request('/api/import/profiles', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, signature, mapping }),
  })
}

export function deleteImportProfile(id) {
  return request(`/api/import/profiles/${id}`, { method: 'DELETE' })
}

export function setBaseCurrency(currency) {
  return request('/api/options/base-currency', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currency }),
  })
}

// Currency totals/budgets/alerts are shown in. null = follow the base currency.
export function saveDisplayCurrency(currency) {
  return request('/api/options/display-currency', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currency: currency || null }),
  })
}

// Budget-alert digest email on/off (Settings).
export function saveAlertDigest(enabled) {
  return request('/api/options/alert-digest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  })
}

// One-click unsubscribe from the link in a digest email (no login needed).
export function unsubscribeDigest(token) {
  return request('/api/alerts/unsubscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  })
}

// Fetch a file with the login token and hand it to the browser as a download.
async function downloadFile(path, filename, failure) {
  const token = getToken()
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new Error(failure)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function exportExpenses(format) {
  return downloadFile(`/api/expenses/export?format=${format}`, format === 'xlsx' ? 'expenses.xlsx' : 'expenses.csv', 'Export failed')
}

// Recent sign-ins and failed password attempts on this account.
export function fetchSignIns() {
  return request('/api/auth/sign-ins')
}

// A full backup of the account (one zip: expenses with their bills, receipts, budgets, income, ...).
export function downloadBackup() {
  const day = new Date().toISOString().slice(0, 10)
  return downloadFile('/api/backup', `expense-backup-${day}.zip`, 'Couldn’t create the backup')
}

// Load a backup made by downloadBackup into this (empty) account. Returns what was restored.
export function restoreBackup(file) {
  const body = new FormData()
  body.append('file', file)
  return request('/api/backup/restore', { method: 'POST', body })
}

function reportQuery({ year, month, scope, spaceIds, format } = {}) {
  const query = scopeQuery(scope, spaceIds).replace(/^\?/, '')
  const parts = [query]
  if (format) parts.push(`format=${encodeURIComponent(format)}`)
  if (year != null) parts.push(`year=${encodeURIComponent(year)}`)
  if (month != null) parts.push(`month=${encodeURIComponent(month)}`)
  const joined = parts.filter(Boolean).join('&')
  return joined ? `?${joined}` : ''
}

// The yearly report, or one month's when `month` (1-12) is given.
export function fetchReport({ year, month, scope, spaceIds } = {}) {
  return request(`/api/reports${reportQuery({ year, month, scope, spaceIds })}`)
}

// Download the same report as an Excel workbook ('xlsx') or a PDF ('pdf').
export function downloadReport({ format, year, month, scope, spaceIds }) {
  const name = `report-${year}${month != null ? `-${String(month).padStart(2, '0')}` : ''}.${format}`
  return downloadFile(`/api/reports/export${reportQuery({ year, month, scope, spaceIds, format })}`, name, 'Couldn’t create the report file')
}

// ── Savings goals ─────────────────────────────────────
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// { goals, summary, limit }: each goal with its progress, unfinished ones first.
export function fetchSavingsGoals() {
  return request('/api/savings-goals')
}

// One goal with progress and its deposits/withdrawals (newest first).
export function fetchSavingsGoal(id) {
  return request(`/api/savings-goals/${id}`)
}

export function createSavingsGoal(goal) {
  return request('/api/savings-goals', json('POST', goal))
}

export function updateSavingsGoal(id, changes) {
  return request(`/api/savings-goals/${id}`, json('PUT', changes))
}

export function deleteSavingsGoal(id) {
  return request(`/api/savings-goals/${id}`, { method: 'DELETE' })
}

// A negative amount takes money back out. Answers with the goal as fetchSavingsGoal does.
export function addSavingsContribution(goalId, contribution) {
  return request(`/api/savings-goals/${goalId}/contributions`, json('POST', contribution))
}

export function deleteSavingsContribution(goalId, contributionId) {
  return request(`/api/savings-goals/${goalId}/contributions/${contributionId}`, { method: 'DELETE' })
}

// ── Categorizer ───────────────────────────────────────
export function suggestCategory(description, shop) {
  const qs = new URLSearchParams({ description: description || '', shop: shop || '' })
  return request(`/api/expenses/categorize/suggest?${qs}`)
}

export function autoCategorize() {
  return request('/api/expenses/categorize/auto', { method: 'POST' })
}

// ── Price tracker ─────────────────────────────────────
export function fetchPriceTrends() {
  return request('/api/analytics/price-trends')
}

// Spend, visits and relative price level per shop. `months` 0 means all time.
export function fetchShopScorecard({ months = 6 } = {}) {
  return request(`/api/analytics/shops?months=${encodeURIComponent(months)}`)
}

// One item's comparison for a chosen selection. `brand`: null = every brand, '' = purchases
// with no brand, otherwise that brand. `shops`: null = every shop, otherwise only those.
export function fetchPriceDetail({ item, unit, category, brand = null, shops = null }) {
  const params = new URLSearchParams({ item })
  if (unit) params.set('unit', unit)
  if (category) params.set('category', category)
  if (brand !== null) params.set('brand', brand)
  if (shops !== null) shops.forEach((shop) => params.append('shop', shop))
  return request(`/api/analytics/price-trends/detail?${params}`)
}

// ── Item / shop name merges ───────────────────────────
// A merge tells the price tracker to treat several spellings as one name. It never
// edits expenses, and deleting the rule undoes it.
export function fetchAliases() {
  return request('/api/aliases')
}

export function fetchAliasSuggestions(kind) {
  return request(`/api/aliases/suggestions?kind=${encodeURIComponent(kind)}`)
}

export function mergeNames(kind, names, canonical) {
  return request('/api/aliases/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, names, canonical }),
  })
}

export function deleteAlias(id) {
  return request(`/api/aliases/${id}`, { method: 'DELETE' })
}

// ── Trips ─────────────────────────────────────────────
export function fetchTrips() {
  return request('/api/trips')
}

export function createTrip(trip) {
  return request('/api/trips', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(trip),
  })
}

export function updateTrip(id, trip) {
  return request(`/api/trips/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(trip),
  })
}

export function deleteTrip(id) {
  return request(`/api/trips/${id}`, { method: 'DELETE' })
}

export function fetchTripSummary(id) {
  return request(`/api/trips/${id}/summary`)
}

export function fetchTripExpenses(id) {
  return request(`/api/trips/${id}/expenses`)
}

export function fetchTripSettlement(id) {
  return request(`/api/trips/${id}/settlement`)
}

// ── Groups (household / business / shared expense spaces) ────
export function fetchGroups() {
  return request('/api/groups')
}

export function createGroup(name, spaceType, currency) {
  return request('/api/groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // currency omitted -> the server uses the creator's base currency
    body: JSON.stringify({ name, space_type: spaceType || 'custom', currency: currency || undefined }),
  })
}

// Changes the space's default currency for NEW expenses; existing ones keep their own.
export function setGroupCurrency(id, name, currency) {
  return request(`/api/groups/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, currency }),
  })
}

export function renameGroup(id, name) {
  return request(`/api/groups/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function deleteGroup(id) {
  return request(`/api/groups/${id}`, { method: 'DELETE' })
}

export function fetchGroupMembers(id) {
  return request(`/api/groups/${id}/members`)
}

export function inviteToGroup(id, email, role = 'editor') {
  return request(`/api/groups/${id}/invite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, role }),
  })
}

// Invitations waiting for the signed-in user: [{ id, group_id, group_name, role, invited_by }].
export function fetchInvitations() {
  return request('/api/groups/invitations')
}

export function acceptInvitation(id) {
  return request(`/api/groups/invitations/${id}/accept`, { method: 'POST' })
}

export function declineInvitation(id) {
  return request(`/api/groups/invitations/${id}/decline`, { method: 'POST' })
}

export function changeMemberRole(id, userId, role) {
  return request(`/api/groups/${id}/members/${userId}/role`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  })
}

export function removeGroupMember(id, userId) {
  return request(`/api/groups/${id}/members/${userId}`, { method: 'DELETE' })
}

export function cancelGroupInvite(id, email) {
  return request(`/api/groups/${id}/invites/${encodeURIComponent(email)}`, { method: 'DELETE' })
}

export function leaveGroup(id) {
  return request(`/api/groups/${id}/leave`, { method: 'POST' })
}

// Let a member file a shared space under one of their own spaces, and/or rename it locally.
export function setMyMapping(id, { localName, localParentGroupId } = {}) {
  return request(`/api/groups/${id}/my-mapping`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ local_name: localName ?? null, local_parent_group_id: localParentGroupId ?? null }),
  })
}
