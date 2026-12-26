import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal()
  const mocked = {}
  for (const k of Object.keys(actual)) mocked[k] = vi.fn(async () => ({}))
  return mocked
})
// The charts print the totals they were given, so the tests can see which data reached them.
vi.mock('../components/Charts.jsx', () => ({
  SpendingTrendChart: ({ data, onSelectMonth }) => (
    <div data-testid="trend-data" onClick={() => onSelectMonth('2026-01')}>{data.map((m) => `${m.month}:${m.total}`).join(',')}</div>
  ),
  CashFlowChart: ({ data, onSelectMonth }) => (
    <div data-testid="flow-data" onClick={() => onSelectMonth('2026-01')}>{data.map((m) => `${m.month}:${m.expenses}/${m.income}`).join(',')}</div>
  ),
}))
vi.mock('../components/MonthDetailDialog.jsx', () => ({
  default: ({ month, excludeCategories }) => <div data-testid="detail">{month}|{excludeCategories.join(',')}</div>,
}))

import * as client from '../api/client.js'
import InsightsPage from '../pages/InsightsPage.jsx'
import CategoryFilter from '../components/CategoryFilter.jsx'

const SHARED = {
  currencies: ['SEK'], displayCurrency: 'SEK', summary: null, budgets: [], onSetBudget: vi.fn(), onDeleteBudget: vi.fn(),
  periodStatus: null, budgetConfig: { period: 'Monthly', rollover: false }, onSetBudgetConfig: vi.fn(), groups: [], trips: [],
  dashboardScope: 'personal', onSetDashboardScope: vi.fn(), dashboardSpaceIds: [], onSetDashboardSpaceIds: vi.fn(),
}
const TRENDS = { monthly: [{ month: '2026-01', total: 1050 }], change: null, current_month: '2026-12' }
const METRICS = { volatility_cv: 1, cash_flow: [{ month: '2026-01', expenses: 1050, income: 1000, cash_flow: -50, cumulative: -50 }] }
const CATEGORIES = [{ category: 'Trip', total: 700 }, { category: 'Food', total: 300 }, { category: 'Uncategorized', total: 50 }]

beforeEach(() => {
  vi.clearAllMocks()
  client.fetchOverviewCharts.mockImplementation(async () => ({
    trends: { monthly: [{ month: '2026-01', total: 350 }], change: null },
    cash_flow: [{ month: '2026-01', expenses: 350, income: 1000, cash_flow: 650, cumulative: 650 }],
  }))
})

const page = () => render(
  <MemoryRouter>
    <InsightsPage trends={TRENDS} metrics={METRICS} categories={CATEGORIES} categoryMonths={[]} {...SHARED} />
  </MemoryRouter>,
)
const panel = (heading) => screen.getByRole('heading', { name: heading }).closest('section')

describe('CategoryFilter', () => {
  it('lists the categories alphabetically, all ticked, and reports what gets unticked', () => {
    const onChange = vi.fn()
    render(<CategoryFilter categories={['Trip', 'Food', 'Food']} excluded={[]} onChange={onChange} />)
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes.map((b) => b.parentElement.textContent)).toEqual(['Food', 'Trip'])
    expect(boxes.every((b) => b.checked)).toBe(true)
    fireEvent.click(boxes[1])
    expect(onChange).toHaveBeenCalledWith(['Trip'])
  })

  it('summarises the choice and can include or exclude everything', () => {
    const onChange = vi.fn()
    render(<CategoryFilter categories={['Food', 'Trip']} excluded={['Trip']} onChange={onChange} />)
    expect(screen.getByText(/1 of 2 categories/)).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Trip' }).checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Include all' }))
    expect(onChange).toHaveBeenLastCalledWith([])
    fireEvent.click(screen.getByRole('button', { name: 'Exclude all' }))
    expect(onChange).toHaveBeenLastCalledWith(['Food', 'Trip'])
  })

  it('renders nothing without categories', () => {
    const { container } = render(<CategoryFilter categories={[]} excluded={[]} onChange={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('Insights overview: category filters on the trend and cash flow', () => {
  it('shows the dashboard numbers without fetching until a category is unticked', () => {
    page()
    expect(screen.getByTestId('trend-data').textContent).toBe('2026-01:1050')
    expect(screen.getByTestId('flow-data').textContent).toBe('2026-01:1050/1000')
    expect(client.fetchOverviewCharts).not.toHaveBeenCalled()
  })

  it('leaves an unticked category out of the spending trend only', async () => {
    page()
    fireEvent.click(within(panel('📈 Spending trend')).getByRole('checkbox', { name: 'Trip' }))

    await waitFor(() => expect(screen.getByTestId('trend-data').textContent).toBe('2026-01:350'))
    expect(client.fetchOverviewCharts).toHaveBeenCalledWith({ exclude: ['Trip'], scope: 'personal', spaceIds: [] })
    expect(screen.getByTestId('flow-data').textContent).toBe('2026-01:1050/1000')
  })

  it('filters the cash flow on its own, keeps income, and says so', async () => {
    page()
    fireEvent.click(within(panel('💸 Cash flow')).getByRole('checkbox', { name: 'Trip' }))

    await waitFor(() => expect(screen.getByTestId('flow-data').textContent).toBe('2026-01:350/1000'))
    expect(screen.getByTestId('trend-data').textContent).toBe('2026-01:1050')
    expect(panel('💸 Cash flow').textContent).toContain('Income is not filtered by category')
  })

  it('goes back to the dashboard numbers when everything is included again', async () => {
    page()
    const trend = panel('📈 Spending trend')
    fireEvent.click(within(trend).getByRole('checkbox', { name: 'Trip' }))
    await waitFor(() => expect(screen.getByTestId('trend-data').textContent).toBe('2026-01:350'))

    fireEvent.click(within(trend).getByRole('button', { name: 'Include all' }))
    await waitFor(() => expect(screen.getByTestId('trend-data').textContent).toBe('2026-01:1050'))
  })

  it('shows an error from the server and keeps the page', async () => {
    client.fetchOverviewCharts.mockImplementation(async () => { throw new Error('boom') })
    page()
    fireEvent.click(within(panel('📈 Spending trend')).getByRole('checkbox', { name: 'Food' }))
    expect((await screen.findByRole('alert')).textContent).toContain('boom')
  })

  it('opens the month window leaving out what the clicked chart leaves out', async () => {
    page()
    fireEvent.click(within(panel('📈 Spending trend')).getByRole('checkbox', { name: 'Trip' }))
    await waitFor(() => expect(screen.getByTestId('trend-data').textContent).toBe('2026-01:350'))

    fireEvent.click(screen.getByTestId('trend-data'))
    expect(screen.getByTestId('detail').textContent).toBe('2026-01|Trip')

    // The cash flow chart has no filter of its own set, so its window leaves nothing out.
    fireEvent.click(screen.getByTestId('flow-data'))
    expect(screen.getByTestId('detail').textContent).toBe('2026-01|')
  })
})
