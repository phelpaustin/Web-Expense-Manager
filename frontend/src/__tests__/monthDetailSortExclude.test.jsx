import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

vi.mock('../api/client.js', () => ({
  fetchExpenses: vi.fn(), fetchIncome: vi.fn(), updateExpense: vi.fn(), deleteExpense: vi.fn(),
  bulkUpdateExpenses: vi.fn(), bulkCopyExpenses: vi.fn(),
}))

import { fetchExpenses, fetchIncome } from '../api/client.js'
import MonthDetailDialog from '../components/MonthDetailDialog.jsx'
import { sortGroups, sortIncome, sortParams, nextSort, DEFAULT_SORT } from '../monthDetail.js'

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

const by = (field, order) => ({ field, order })

describe('sorting helpers', () => {
  it('starts text columns A to Z and dates and amounts newest/biggest first, then flips', () => {
    expect(nextSort(DEFAULT_SORT, 'amount')).toEqual(by('amount', 'desc'))
    expect(nextSort(by('amount', 'desc'), 'amount')).toEqual(by('amount', 'asc'))
    expect(nextSort(by('amount', 'asc'), 'amount')).toEqual(by('amount', 'desc'))
    expect(nextSort(DEFAULT_SORT, 'shop')).toEqual(by('shop', 'asc'))
    expect(nextSort(DEFAULT_SORT, 'date')).toEqual(by('date', 'asc'))
    expect(sortParams(by('shop', 'asc'))).toEqual({ sort: 'shop', order: 'asc' })
  })

  it('orders purchases by the chosen column, a bill by its total, and leaves date to the server', () => {
    const bill = { shop: 'Costco', items: [{ description: 'a', category: 'Food', amount: '10' }, { description: 'b', category: 'Home', amount: '5.50' }] }
    const one = { shop: 'ICA', items: [{ description: 'Milk', category: 'Food', amount: '20' }] }
    const small = { shop: 'Axfood', items: [{ description: 'Gum', category: 'Candy', amount: '1' }] }
    const groups = [bill, one, small]
    expect(sortGroups(groups, by('amount', 'desc'))).toEqual([one, bill, small])
    expect(sortGroups(groups, by('amount', 'asc'))).toEqual([small, bill, one])
    expect(sortGroups(groups, by('shop', 'asc'))).toEqual([small, bill, one])
    expect(sortGroups(groups, by('description', 'asc'))).toEqual([bill, small, one]) // Costco, Gum, Milk
    expect(sortGroups(groups, by('category', 'asc'))).toEqual([bill, small, one]) // "2 categories", Candy, Food
    expect(sortGroups(groups, by('date', 'asc'))).toBe(groups)
  })

  it('sorts income by any of its columns', () => {
    expect(sortIncome(INCOME, by('date', 'desc')).map((r) => r.id)).toEqual([2, 1])
    expect(sortIncome(INCOME, by('date', 'asc')).map((r) => r.id)).toEqual([1, 2])
    expect(sortIncome(INCOME, by('amount', 'desc')).map((r) => r.id)).toEqual([2, 1])
    expect(sortIncome(INCOME, by('source', 'asc')).map((r) => r.id)).toEqual([1, 2])
  })
})

describe('MonthDetailDialog: excluded categories and sorting', () => {
  it('asks for newest first by default and leaves nothing out', async () => {
    open()
    await screen.findByTestId('month-expenses')
    expect(fetchExpenses).toHaveBeenCalledWith(expect.objectContaining({ sort: 'date', order: 'desc', exclude_category: [] }))
    expect(screen.queryByTestId('month-left-out')).toBeNull()
    expect(within(screen.getByTestId('month-expenses')).getByRole('columnheader', { name: /Date/ }).getAttribute('aria-sort')).toBe('descending')
  })

  it('leaves the excluded categories out of the request and says so', async () => {
    open({ excludeCategories: ['Trip', 'Rent'] })
    await screen.findByTestId('month-expenses')
    expect(fetchExpenses).toHaveBeenCalledWith(expect.objectContaining({ exclude_category: ['Trip', 'Rent'] }))
    expect(screen.getByTestId('month-left-out').textContent).toContain('Trip, Rent')
  })

  it('sorts by a column heading, and a second click reverses it', async () => {
    open()
    const table = await screen.findByTestId('month-expenses')
    fetchExpenses.mockClear()

    fireEvent.click(within(table).getByRole('button', { name: /Amount/ }))
    await waitFor(() => expect(fetchExpenses).toHaveBeenCalledWith(expect.objectContaining({ sort: 'amount', order: 'desc' })))
    await waitFor(() => expect(descriptions()).toEqual(['Rent', 'Bread', 'Milk']))
    expect(within(table).getByRole('columnheader', { name: /Amount/ }).getAttribute('aria-sort')).toBe('descending')

    fireEvent.click(within(table).getByRole('button', { name: /Amount/ }))
    await waitFor(() => expect(descriptions()).toEqual(['Milk', 'Bread', 'Rent']))
    expect(fetchExpenses).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'amount', order: 'asc' }))

    fireEvent.click(within(table).getByRole('button', { name: /Description/ }))
    await waitFor(() => expect(fetchExpenses).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'description', order: 'asc' })))
    await waitFor(() => expect(descriptions()).toEqual(['Bread', 'Milk', 'Rent']))
  })

  it('sorts the income table by its own headings', async () => {
    open()
    const income = await screen.findByTestId('month-income')
    const sources = () => within(income).getAllByRole('row').slice(1).map((r) => r.cells[1].textContent)
    expect(sources()).toEqual(['Salary', 'Gift']) // newest first
    fireEvent.click(within(income).getByRole('button', { name: /Amount/ }))
    expect(sources()).toEqual(['Salary', 'Gift'])
    fireEvent.click(within(income).getByRole('button', { name: /Amount/ }))
    expect(sources()).toEqual(['Gift', 'Salary'])
  })
})
