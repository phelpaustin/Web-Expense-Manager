import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

vi.mock('../api/client.js', () => ({
  fetchExpenses: vi.fn(), fetchIncome: vi.fn(), updateExpense: vi.fn(), deleteExpense: vi.fn(),
  bulkUpdateExpenses: vi.fn(), bulkCopyExpenses: vi.fn(),
}))

import { fetchExpenses, fetchIncome } from '../api/client.js'
import MonthDetailDialog from '../components/MonthDetailDialog.jsx'
import { sortGroups, sortIncome, sortParams } from '../monthDetail.js'

const row = (id, description, amount, date = '2025-01-10') => ({ id, date, description, shop: '', category: 'Food', amount, currency: 'SEK' })
const INCOME = [
  { id: 1, date: '2025-01-05', amount: '500', source: 'Gift', note: '', currency: 'SEK' },
  { id: 2, date: '2025-01-25', amount: '40000', source: 'Salary', note: '', currency: 'SEK' },
]

beforeEach(() => {
  vi.clearAllMocks()
  fetchExpenses.mockResolvedValue({ items: [row(1, 'Milk', '25.50'), row(2, 'Rent', '9000'), row(3, 'Bread', '30')], total: 3 })
  fetchIncome.mockResolvedValue(INCOME)
})

const open = (props = {}) => render(<MonthDetailDialog month="2025-01" scope="all" spaceIds={[]} onClose={() => {}} onChangeMonth={() => {}} {...props} />)
const descriptions = () => within(screen.getByTestId('month-expenses')).getAllByRole('row').slice(1).map((r) => r.cells[2].textContent)

describe('sorting helpers', () => {
  it('maps the choice to the server parameters and falls back to newest first', () => {
    expect(sortParams('amount-asc')).toEqual({ sort: 'amount', order: 'asc' })
    expect(sortParams('nonsense')).toEqual({ sort: 'date', order: 'desc' })
  })

  it('orders bills by their total and leaves date orders to the server', () => {
    const groups = [{ items: [{ amount: '10' }, { amount: '5.50' }] }, { items: [{ amount: '20' }] }, { items: [{ amount: '1' }] }]
    expect(sortGroups(groups, 'amount-desc').map((g) => g.items.length)).toEqual([1, 2, 1])
    expect(sortGroups(groups, 'amount-asc').map((g) => g.items[0].amount)).toEqual(['1', '10', '20'])
    expect(sortGroups(groups, 'date-asc')).toBe(groups)
  })

  it('sorts income by date or amount', () => {
    expect(sortIncome(INCOME, 'date-desc').map((r) => r.id)).toEqual([2, 1])
    expect(sortIncome(INCOME, 'date-asc').map((r) => r.id)).toEqual([1, 2])
    expect(sortIncome(INCOME, 'amount-asc').map((r) => r.id)).toEqual([1, 2])
    expect(sortIncome(INCOME, 'amount-desc').map((r) => r.id)).toEqual([2, 1])
  })
})

describe('MonthDetailDialog: excluded categories and sorting', () => {
  it('asks for newest first by default and leaves nothing out', async () => {
    open()
    await screen.findByTestId('month-expenses')
    expect(fetchExpenses).toHaveBeenCalledWith(expect.objectContaining({ sort: 'date', order: 'desc', exclude_category: [] }))
    expect(screen.queryByTestId('month-left-out')).toBeNull()
  })

  it('leaves the excluded categories out of the request and says so', async () => {
    open({ excludeCategories: ['Trip', 'Rent'] })
    await screen.findByTestId('month-expenses')
    expect(fetchExpenses).toHaveBeenCalledWith(expect.objectContaining({ exclude_category: ['Trip', 'Rent'] }))
    expect(screen.getByTestId('month-left-out').textContent).toContain('Trip, Rent')
  })

  it('sorts by amount, highest first, then lowest first', async () => {
    open()
    await screen.findByTestId('month-expenses')
    fetchExpenses.mockClear()

    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'amount-desc' } })
    await waitFor(() => expect(fetchExpenses).toHaveBeenCalledWith(expect.objectContaining({ sort: 'amount', order: 'desc' })))
    await waitFor(() => expect(descriptions()).toEqual(['Rent', 'Bread', 'Milk']))

    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'amount-asc' } })
    await waitFor(() => expect(descriptions()).toEqual(['Milk', 'Bread', 'Rent']))
    const income = within(screen.getByTestId('month-income')).getAllByRole('row').slice(1).map((r) => r.cells[1].textContent)
    expect(income).toEqual(['Gift', 'Salary'])
  })
})
