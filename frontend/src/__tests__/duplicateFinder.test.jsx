import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal()
  const mocked = {}
  for (const k of Object.keys(actual)) mocked[k] = vi.fn(async () => ({}))
  return mocked
})

import * as client from '../api/client.js'
import DuplicateFinder from '../components/DuplicateFinder.jsx'
import { allButFirst, deleteConfirmText, emptiedGroups, fieldsParam } from '../duplicateFinder.js'

const entry = (id, extra = {}) => ({
  id, date: '2026-10-03', amount: '45.00', currency: 'SEK', shop: 'ICA', description: `Milk ${id}`,
  category: 'Food', source_bill_id: null, recurring: false, bill_total_only: false, ...extra,
})
const RESULT = {
  fields: ['date', 'amount', 'shop'], searched: 10, searched_everything: true, group_count: 2, entry_count: 5, truncated: false,
  groups: [
    { matched: { date: '2026-10-03', amount: '45.00', currency: 'SEK', shop: 'ICA' }, entries: [entry(1), entry(2), entry(3)] },
    { matched: { date: '2026-09-01', amount: '12.00', currency: 'SEK', shop: 'Coop' }, entries: [entry(7, { shop: 'Coop' }), entry(8, { shop: 'Coop' })] },
  ],
}
const EMPTY = { ...RESULT, groups: [], group_count: 0, entry_count: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  client.fetchDuplicateFinder.mockImplementation(async () => RESULT)
  client.bulkDeleteExpenses.mockImplementation(async (ids) => ({ deleted: ids.length, skipped: 0 }))
})
afterEach(() => vi.restoreAllMocks())

describe('duplicate finder helpers', () => {
  it('orders the picked fields and joins them', () => {
    expect(fieldsParam(['shop', 'date'])).toBe('date,shop')
  })
  it('keeps the first entry of each group', () => {
    expect(allButFirst(RESULT.groups)).toEqual([2, 3, 8])
  })
  it('counts groups that would be emptied', () => {
    expect(emptiedGroups(RESULT.groups, new Set([7, 8, 2]))).toBe(1)
    expect(emptiedGroups(RESULT.groups, new Set([2, 3]))).toBe(0)
  })
  it('warns in the confirmation only when a group is emptied', () => {
    expect(deleteConfirmText(1, 0)).not.toMatch(/none would be left/)
    expect(deleteConfirmText(3, 1)).toMatch(/none would be left/)
  })
})

describe('DuplicateFinder', () => {
  const view = (props = {}) => render(<DuplicateFinder scope="personal" spaceIds={[]} onChanged={vi.fn()} {...props} />)

  it('searches with date, amount and shop by default and lists the groups', async () => {
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))

    expect(client.fetchDuplicateFinder).toHaveBeenCalledWith(
      expect.objectContaining({ fields: 'date,amount,shop', ignoreSameReceipt: true, scope: 'personal' }),
    )
    expect((await screen.findByTestId('duplicate-summary')).textContent).toContain('2 groups of matching entries (5 entries)')
    expect(screen.getAllByRole('group')).toHaveLength(3) // two groups plus the fieldset
  })

  it('lets you pick other fields and a date range', async () => {
    view()
    fireEvent.click(screen.getByLabelText('Shop'))
    fireEvent.click(screen.getByLabelText('Description'))
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-01-01' } })
    fireEvent.click(screen.getByLabelText('Ignore identical items on the same receipt'))
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))

    expect(client.fetchDuplicateFinder).toHaveBeenCalledWith(
      expect.objectContaining({ fields: 'date,amount,description', dateFrom: '2026-01-01', ignoreSameReceipt: false }),
    )
  })

  it('will not search without a field', async () => {
    view()
    for (const name of ['Date', 'Amount', 'Shop']) fireEvent.click(screen.getByLabelText(name))
    expect(screen.getByRole('button', { name: 'Find duplicates' }).disabled).toBe(true)
  })

  it('says so when nothing matches', async () => {
    client.fetchDuplicateFinder.mockImplementation(async () => EMPTY)
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))
    expect(await screen.findByText('No duplicates found for these fields.')).toBeTruthy()
  })

  it('deletes only the ticked entries after confirming, then searches again', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const onChanged = vi.fn()
    view({ onChanged })
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))
    await screen.findByTestId('duplicate-summary')

    fireEvent.click(screen.getByLabelText(/entry 2\)/))
    fireEvent.click(screen.getByLabelText(/entry 8\)/))
    client.fetchDuplicateFinder.mockImplementation(async () => EMPTY)
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (2)' }))

    expect(window.confirm).toHaveBeenCalledWith(expect.not.stringMatching(/none would be left/))
    await waitFor(() => expect(client.bulkDeleteExpenses).toHaveBeenCalledWith([2, 8]))
    expect(onChanged).toHaveBeenCalled()
    expect(await screen.findByText('No duplicates found for these fields.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Deleted 2 entries.')
  })

  it('does nothing when the confirmation is declined', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))
    await screen.findByTestId('duplicate-summary')
    fireEvent.click(screen.getByLabelText(/entry 3\)/))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }))
    expect(client.bulkDeleteExpenses).not.toHaveBeenCalled()
  })

  it('selects all but the first entry of every group, and warns if a group would be emptied', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))
    await screen.findByTestId('duplicate-summary')

    fireEvent.click(screen.getByRole('button', { name: 'Select all but the first of each group' }))
    expect(screen.getByRole('button', { name: 'Delete selected (3)' })).toBeTruthy()
    expect(screen.getByLabelText(/entry 1\)/).checked).toBe(false)

    fireEvent.click(screen.getByLabelText(/entry 1\)/))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (4)' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/every entry, so none would be left/))
  })

  it('shows an error from the server', async () => {
    client.fetchDuplicateFinder.mockImplementation(async () => { throw new Error('Unknown field') })
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Find duplicates' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Unknown field')
  })
})
