import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal()
  const mocked = {}
  for (const k of Object.keys(actual)) mocked[k] = vi.fn(async () => ({}))
  return mocked
})
vi.mock('../components/Charts.jsx', () => ({
  SpendingTrendChart: ({ data }) => <div data-testid="trend-data">{data.map((m) => m.month).join(',')}</div>,
}))

import * as client from '../api/client.js'
import DashboardPage from '../pages/DashboardPage.jsx'
import { asOfFor, dashboardYears, periodTitle } from '../dashboardPeriod.js'

const TODAY = new Date(2026, 11, 26) // 26 December 2026

describe('dashboardPeriod helpers', () => {
  it('lists the years with spending plus this one, newest first', () => {
    expect(dashboardYears([{ month: '2024-11' }, { month: '2025-01' }, { month: '2025-02' }], TODAY)).toEqual([2026, 2025, 2024])
    expect(dashboardYears(undefined, TODAY)).toEqual([2026])
  })

  it('is live for the current year and ends a past year or month on its last day', () => {
    expect(asOfFor(2026, 0, TODAY)).toBeNull()
    expect(asOfFor(2026, 12, TODAY)).toBeNull()
    expect(asOfFor(2026, 3, TODAY)).toBe('2026-03-31')
    expect(asOfFor(2025, 0, TODAY)).toBe('2025-12-31')
    expect(asOfFor(2024, 2, TODAY)).toBe('2024-02-29')
  })

  it('titles the view', () => {
    expect(periodTitle(2025, 0)).toBe('2025')
    expect(periodTitle(2025, 11)).toBe('November 2025')
  })
})

const LIVE_TRENDS = { monthly: [{ month: '2025-03', total: 1 }, { month: '2026-01', total: 2 }], change: null }
const PAST = {
  summary: { total: 500, count: 2, by_category: {}, currency: 'SEK', unconverted_count: 0 },
  budgets: [], trends: { monthly: [{ month: '2025-03', total: 300 }], change: null },
  metrics: null, period_status: null, budget_risk: null, as_of: '2025-12-31',
}

function page(props = {}) {
  return (
    <MemoryRouter>
      <DashboardPage
        currencies={['SEK']} displayCurrency="SEK" summary={{ total: 550, count: 3, by_category: {}, currency: 'SEK', unconverted_count: 0 }}
        budgets={[]} trends={LIVE_TRENDS} onSetBudget={vi.fn()} onDeleteBudget={vi.fn()} metrics={null} periodStatus={null}
        budgetConfig={{ period: 'Annual', rollover: false, excluded_categories: [] }} groups={[]} trips={[]}
        dashboardScope="all" onSetDashboardScope={vi.fn()} dashboardSpaceIds={[]} onSetDashboardSpaceIds={vi.fn()} {...props}
      />
    </MemoryRouter>
  )
}

describe('Dashboard period picker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    client.fetchDashboard.mockImplementation(async () => PAST)
  })

  it('shows the live dashboard without fetching until another year is picked', () => {
    render(page())
    expect(client.fetchDashboard).not.toHaveBeenCalled()
    expect(screen.getByTestId('trend-data').textContent).toBe('2025-03,2026-01')
    expect(screen.queryByTestId('dashboard-as-of')).toBeNull()
  })

  it('offers the years that have data', () => {
    render(page())
    const years = [...screen.getByLabelText('Year').querySelectorAll('option')].map((o) => o.value)
    expect(years).toEqual([String(new Date().getFullYear()), '2025'].sort().reverse())
  })

  it('shows the previous year as of its last day, then goes back to latest', async () => {
    render(page())
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2025' } })

    await waitFor(() => expect(screen.getByTestId('trend-data').textContent).toBe('2025-03'))
    expect(client.fetchDashboard).toHaveBeenCalledWith('all', [], { includeAlerts: false, asOf: '2025-12-31' })
    expect(screen.getByTestId('dashboard-as-of').textContent).toContain('end of 2025')
    expect(screen.getByText('SEK 500.00', { exact: false })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Back to latest' }))
    expect(screen.getByTestId('trend-data').textContent).toBe('2025-03,2026-01')
    expect(screen.queryByTestId('dashboard-as-of')).toBeNull()
  })

  it('can narrow a past year to one month', async () => {
    render(page())
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2025' } })
    await waitFor(() => expect(client.fetchDashboard).toHaveBeenCalled())
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '11' } })
    await waitFor(() => expect(client.fetchDashboard).toHaveBeenLastCalledWith('all', [], { includeAlerts: false, asOf: '2025-11-30' }))
    expect(screen.getByTestId('dashboard-as-of').textContent).toContain('November 2025')
  })

  it('shows an error from the server', async () => {
    client.fetchDashboard.mockImplementation(async () => { throw new Error('boom') })
    render(page())
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2025' } })
    expect((await screen.findByRole('alert')).textContent).toContain('boom')
  })
})
