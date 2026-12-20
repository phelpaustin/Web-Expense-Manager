import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal()
  const mocked = {}
  for (const k of Object.keys(actual)) mocked[k] = vi.fn(async () => ({}))
  return mocked
})
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>
  const None = () => null
  return {
    BarChart: Pass, Bar: Pass, Cell: None, ErrorBar: None, CartesianGrid: None, XAxis: None, YAxis: None, Tooltip: None, ResponsiveContainer: Pass,
    AreaChart: Pass, Area: None, LineChart: Pass, Line: None, PieChart: Pass, Pie: Pass, Legend: None,
  }
})

import { setDisplayCurrency } from '../format.js'
import { TOTAL_BUDGET_KEY } from '../constants.js'
import BudgetSettings, { budgetCategoryChoices } from '../components/BudgetSettings.jsx'
import SettingsPage from '../pages/SettingsPage.jsx'
import DashboardPage from '../pages/DashboardPage.jsx'

beforeAll(() => setDisplayCurrency('USD'))

const TOTAL_ROW = { category: 'Total', budget: 1000, spent: 300, remaining: 700, pct: 30, status: 'ok' }
const PERIOD = { period: 'Monthly', label: 'December 2026', budget: 1000, effective: 1000, spent: 300, remaining: 700, pct: 30, status: 'ok' }

function setup(over = {}) {
  const props = {
    budgets: [TOTAL_ROW],
    periodStatus: PERIOD,
    budgetConfig: { period: 'Monthly', rollover: false, excluded_categories: [] },
    categories: ['Food', 'Trip'],
    currencies: ['SEK', 'USD'],
    displayCurrency: 'USD',
    onSetBudget: vi.fn(async () => true),
    onDeleteBudget: vi.fn(async () => {}),
    onSetBudgetConfig: vi.fn(async () => {}),
    ...over,
  }
  render(<BudgetSettings {...props} />)
  return props
}

describe('which categories are offered', () => {
  it('lists the users categories, Uncategorized, and an excluded name that is no longer a category, once each', () => {
    expect(budgetCategoryChoices(['Food', 'Trip'], ['trip', 'Gifts'])).toEqual(['Food', 'Trip', 'Uncategorized', 'Gifts'])
  })
})

describe('Settings -> Budget', () => {
  beforeEach(() => vi.clearAllMocks())

  it('counts every category by default and says what the budget is now', () => {
    setup()

    expect(screen.getByLabelText('Food').checked).toBe(true)
    expect(screen.getByLabelText('Trip').checked).toBe(true)
    expect(screen.getByLabelText('Uncategorized').checked).toBe(true)
    expect(screen.getByText(/\$1,000\.00/)).toBeTruthy()
    expect(screen.getByText(/\$12,000\.00 per year/)).toBeTruthy()
  })

  it('switching a category off saves it as excluded, keeping the period and rollover', async () => {
    const p = setup({ budgetConfig: { period: 'Annual', rollover: true, excluded_categories: [] } })

    fireEvent.click(screen.getByLabelText('Trip'))

    await waitFor(() => expect(p.onSetBudgetConfig).toHaveBeenCalledWith('Annual', true, ['Trip']))
  })

  it('switching it back on removes it whatever its spelling, and one button counts everything again', async () => {
    const p = setup({ budgetConfig: { period: 'Monthly', rollover: false, excluded_categories: ['trip', 'Food'] } })

    expect(screen.getByLabelText('Trip').checked).toBe(false)
    expect(screen.getByText(/Not counted: Food, Trip\./)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Trip'))
    await waitFor(() => expect(p.onSetBudgetConfig).toHaveBeenCalledWith('Monthly', false, ['Food']))

    fireEvent.click(screen.getByRole('button', { name: 'Count every category' }))
    await waitFor(() => expect(p.onSetBudgetConfig).toHaveBeenLastCalledWith('Monthly', false, []))
  })

  it('changing the period or rollover leaves the excluded list alone', async () => {
    const p = setup({ budgetConfig: { period: 'Monthly', rollover: false, excluded_categories: ['Trip'] } })

    fireEvent.change(screen.getByLabelText('Budget period'), { target: { value: 'Weekly' } })
    await waitFor(() => expect(p.onSetBudgetConfig).toHaveBeenCalledWith('Weekly', false, undefined))
  })

  it('saves a monthly amount as typed and a yearly one split over twelve months', async () => {
    const p = setup()

    fireEvent.change(screen.getByLabelText('Budget amount'), { target: { value: '2500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }))
    await waitFor(() => expect(p.onSetBudget).toHaveBeenCalledWith(TOTAL_BUDGET_KEY, 2500, ''))

    fireEvent.change(screen.getByLabelText('Amount is per'), { target: { value: 'year' } })
    fireEvent.change(screen.getByLabelText('Budget amount'), { target: { value: '12000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }))
    await waitFor(() => expect(p.onSetBudget).toHaveBeenLastCalledWith(TOTAL_BUDGET_KEY, 1000, ''))
  })

  it('refuses an empty amount and can remove the overall budget', async () => {
    const p = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }))
    expect(await screen.findByText('Enter an amount greater than zero.')).toBeTruthy()
    expect(p.onSetBudget).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Remove overall budget' }))
    await waitFor(() => expect(p.onDeleteBudget).toHaveBeenCalledWith(TOTAL_BUDGET_KEY))
  })

  it('without an overall budget it invites you to set one and offers no remove button', () => {
    setup({ budgets: [], periodStatus: null })

    expect(screen.getByText(/No overall budget yet/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove overall budget' })).toBeNull()
  })

  it('is a tab on the Settings page when the budget props are given', () => {
    const props = {
      budgets: [], periodStatus: null, budgetConfig: { period: 'Monthly', rollover: false, excluded_categories: [] },
      onSetBudget: vi.fn(), onDeleteBudget: vi.fn(), onSetBudgetConfig: vi.fn(),
    }
    render(
      <MemoryRouter>
        <SettingsPage user={{ email: 'a@b.c' }} options={{ categories: ['Food'], subcategories: {}, units: [], shops: [] }}
          onOptionsUpdated={vi.fn()} onError={vi.fn()} budget={props} initialTab="budget" />
      </MemoryRouter>,
    )

    expect(screen.getByRole('button', { name: 'Budget' })).toBeTruthy()
    expect(screen.getByLabelText('Food')).toBeTruthy()
  })
})

describe('Dashboard', () => {
  function page(props = {}) {
    return (
      <MemoryRouter>
        <DashboardPage
          currencies={['SEK']} displayCurrency="SEK" summary={null} budgets={[TOTAL_ROW]} trends={{ change: null, current_month: null, months: [] }}
          onSetBudget={vi.fn()} onDeleteBudget={vi.fn()} metrics={null} periodStatus={PERIOD}
          budgetConfig={{ period: 'Monthly', rollover: false, excluded_categories: [] }}
          groups={[]} trips={[]} dashboardScope="all" onSetDashboardScope={vi.fn()}
          dashboardSpaceIds={[]} onSetDashboardSpaceIds={vi.fn()} {...props}
        />
      </MemoryRouter>
    )
  }

  it('points to the budget settings and has no period or rollover controls any more', () => {
    render(page())

    expect(screen.getByRole('link', { name: 'Budget settings' }).getAttribute('href')).toBe('/settings?tab=budget')
    expect(screen.queryByText('Rollover')).toBeNull()
    expect(screen.queryByTestId('budget-excluded-note')).toBeNull()
  })

  it('says which categories are not counted', () => {
    render(page({ budgetConfig: { period: 'Monthly', rollover: false, excluded_categories: ['Trip', 'Gifts'] } }))

    expect(screen.getByTestId('budget-excluded-note').textContent).toBe('Not counted towards this budget: Trip, Gifts.')
  })

  it('shows the Total row read-only: no amount box, no delete button', () => {
    render(page())

    expect(screen.queryByTitle('Delete budget')).toBeNull()
    expect(screen.queryByTitle('Budget amount — edit and press Enter')).toBeNull()
  })

  it('does not offer an overall budget in the add form any more', () => {
    render(page({ budgets: [], periodStatus: null }))

    expect(screen.queryByText('Overall budget')).toBeNull()
    expect(screen.getByPlaceholderText('e.g. Groceries')).toBeTruthy()
  })
})
