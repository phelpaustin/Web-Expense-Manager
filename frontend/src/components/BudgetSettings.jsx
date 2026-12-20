import { useState } from 'react'
import CurrencySelect from './CurrencySelect.jsx'
import { TOTAL_BUDGET_KEY } from '../constants.js'
import { money } from '../format.js'

const PERIODS = ['Weekly', 'Monthly', 'Annual']
const UNCATEGORIZED = 'Uncategorized'

const sameCategory = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

// The categories to offer: the user's own, "Uncategorized", and any excluded name no longer in the list
// (so it can still be switched back on).
export function budgetCategoryChoices(categories = [], excluded = []) {
  const all = [...categories, UNCATEGORIZED, ...excluded]
  return all.filter((name, i) => name && all.findIndex((other) => sameCategory(other, name)) === i)
}

// Settings -> Budget: the overall budget (amount, period, rollover) and which categories count towards it.
// Category budgets (Dashboard) are separate and always measure their own category.
export default function BudgetSettings({
  budgets = [],
  periodStatus,
  budgetConfig,
  categories = [],
  currencies = [],
  displayCurrency,
  onSetBudget,
  onDeleteBudget,
  onSetBudgetConfig,
}) {
  const excluded = budgetConfig.excluded_categories || []
  const total = periodStatus ? budgets.find((b) => b.category === 'Total') : null
  const monthly = total ? Number(total.budget) : null

  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState('month')
  const [currency, setCurrency] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  async function handleSave(event) {
    event.preventDefault()
    setMessage(null)
    const typed = Number(amount)
    if (!(typed > 0)) {
      setMessage({ type: 'error', text: 'Enter an amount greater than zero.' })
      return
    }
    // The budget is kept per month; a yearly figure is split over twelve months.
    const perMonth = unit === 'year' ? Math.round((typed / 12) * 100) / 100 : typed
    if (!(perMonth > 0)) {
      setMessage({ type: 'error', text: 'That yearly amount is too small to split over twelve months.' })
      return
    }
    setBusy(true)
    const saved = await onSetBudget(TOTAL_BUDGET_KEY, perMonth, currency)
    setBusy(false)
    if (saved) {
      setAmount('')
      setMessage({ type: 'ok', text: 'Budget saved.' })
    } else {
      setMessage({ type: 'error', text: 'Could not save the budget. Please try again.' })
    }
  }

  async function saveConfig(period, rollover, excludedList) {
    setBusy(true)
    try {
      await onSetBudgetConfig(period, rollover, excludedList)
    } finally {
      setBusy(false)
    }
  }

  function toggleCategory(name, counts) {
    const rest = excluded.filter((c) => !sameCategory(c, name))
    saveConfig(budgetConfig.period, budgetConfig.rollover, counts ? rest : [...rest, name])
  }

  const choices = budgetCategoryChoices(categories, excluded)
  const leftOut = choices.filter((name) => excluded.some((c) => sameCategory(c, name)))

  return (
    <>
      <section className="panel">
        <h2>🎯 Overall budget</h2>
        {monthly ? (
          <p className="muted-note">
            Currently <strong>{money(monthly)}</strong> per month ({money(monthly * 12)} per year).
          </p>
        ) : (
          <p className="muted-note">No overall budget yet. Set one to follow your total spending against a limit.</p>
        )}
        <form className="budget-settings-form" onSubmit={handleSave}>
          <label className="budget-create-field">
            {monthly ? 'New amount' : 'Amount'}
            <input
              type="number"
              aria-label="Budget amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              min="0.01"
              step="0.01"
              placeholder="0.00"
            />
          </label>
          <select aria-label="Amount is per" value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="month">per month</option>
            <option value="year">per year</option>
          </select>
          <CurrencySelect
            value={currency}
            onChange={setCurrency}
            currencies={currencies}
            defaultCurrency={displayCurrency}
            title="Currency of this budget"
          />
          <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save budget'}</button>
          {monthly && (
            <button type="button" className="ghost-btn" disabled={busy} onClick={() => onDeleteBudget(TOTAL_BUDGET_KEY)}>
              Remove overall budget
            </button>
          )}
        </form>
        {message && <div className={message.type === 'ok' ? 'ok-note' : 'auth-error'} role="status">{message.text}</div>}

        <h3>How it is followed</h3>
        <div className="budget-settings-form">
          <label className="budget-create-field">
            Show the budget for
            <select
              aria-label="Budget period"
              value={budgetConfig.period}
              disabled={busy}
              onChange={(e) => saveConfig(e.target.value, budgetConfig.rollover)}
            >
              {PERIODS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={budgetConfig.rollover}
              disabled={busy}
              onChange={(e) => saveConfig(budgetConfig.period, e.target.checked)}
            />
            Carry unspent budget over to the next period
          </label>
        </div>
      </section>

      <section className="panel">
        <h2>What counts towards the overall budget</h2>
        <p className="muted-note">
          Every category counts unless you switch it off, for example Trip. Switched-off categories are left out of
          the overall budget&apos;s spending, its warnings and the chance of going over. A budget you set on a single
          category (on the Dashboard) still measures that category.
        </p>
        <div className="budget-category-list" role="group" aria-label="Categories that count towards the overall budget">
          {choices.map((name) => {
            const counts = !excluded.some((c) => sameCategory(c, name))
            return (
              <label key={name} className="checkbox-label budget-category-option">
                <input type="checkbox" checked={counts} disabled={busy} onChange={() => toggleCategory(name, !counts)} />
                {name}
              </label>
            )
          })}
        </div>
        {leftOut.length > 0 && (
          <p className="muted-note">
            Not counted: {leftOut.join(', ')}.{' '}
            <button
              type="button"
              className="ghost-btn"
              disabled={busy}
              onClick={() => saveConfig(budgetConfig.period, budgetConfig.rollover, [])}
            >
              Count every category
            </button>
          </p>
        )}
      </section>
    </>
  )
}
