import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react'

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal()
  const mocked = {}
  for (const k of Object.keys(actual)) mocked[k] = vi.fn(async () => ({}))
  return mocked
})

import * as client from '../api/client.js'
import { useUndo } from '../hooks/useUndo.js'
import UndoBar from '../components/UndoBar.jsx'
import { useExpenseHandlers, expenseRestoreBody } from '../hooks/useExpenseHandlers.js'
import { useIncomeHandlers } from '../hooks/useIncomeHandlers.js'

const EXPENSE = {
  id: 7, date: '2026-12-01', category: 'Food', subcategory: 'Snacks', description: 'Milk', amount: '12.50', quantity: 2,
  unit: 'L', shop: 'ICA', brand: 'Arla', currency: 'SEK', group_id: 3, covers_from: '2026-12-01', covers_to: '2026-12-03',
}

beforeEach(() => vi.clearAllMocks())

describe('useUndo', () => {
  it('runs the stored undo once, confirms it and bumps the revision', async () => {
    const run = vi.fn(async () => {})
    const { result } = renderHook(() => useUndo(vi.fn()))

    act(() => result.current.offerUndo('Expense updated.', run))
    expect(result.current.pending).toMatchObject({ label: 'Expense updated.', kind: 'offer' })
    expect(result.current.revision).toBe(0)

    await act(async () => {
      await result.current.undo()
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toMatchObject({ label: 'Change undone.', kind: 'done' })
    expect(result.current.revision).toBe(1)

    await act(async () => {
      await result.current.undo()
    })
    expect(run).toHaveBeenCalledTimes(1) // nothing left to undo
  })

  it('reports a failed undo and drops the offer', async () => {
    const setError = vi.fn()
    const { result } = renderHook(() => useUndo(setError))
    act(() => result.current.offerUndo('x', async () => { throw new Error('nope') }))

    await act(async () => {
      await result.current.undo()
    })

    expect(setError).toHaveBeenCalledWith('Could not undo: nope')
    expect(result.current.pending).toBeNull()
  })

  it('a newer edit replaces the older offer', async () => {
    const first = vi.fn(async () => {})
    const second = vi.fn(async () => {})
    const { result } = renderHook(() => useUndo(vi.fn()))
    act(() => result.current.offerUndo('one', first))
    act(() => result.current.offerUndo('two', second))

    await act(async () => {
      await result.current.undo()
    })

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})

describe('UndoBar', () => {
  afterEach(() => vi.useRealTimers())

  const bar = (over = {}) => ({ pending: { id: 1, label: 'Updated 3 expenses.', kind: 'offer' }, busy: false, undo: vi.fn(), dismissUndo: vi.fn(), ...over })

  it('shows what changed with Undo and dismiss buttons', () => {
    const u = bar()
    render(<UndoBar undo={u} />)

    expect(screen.getByText('Updated 3 expenses.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(u.undo).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(u.dismissUndo).toHaveBeenCalled()
  })

  it('renders nothing without an offer and no Undo button once undone', () => {
    const { container, rerender } = render(<UndoBar undo={bar({ pending: null })} />)
    expect(container.firstChild).toBeNull()

    rerender(<UndoBar undo={bar({ pending: { id: 2, label: 'Change undone.', kind: 'done' } })} />)
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('goes away by itself after a minute', () => {
    vi.useFakeTimers()
    const u = bar()
    render(<UndoBar undo={u} />)

    vi.advanceTimersByTime(59_000)
    expect(u.dismissUndo).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2_000)
    expect(u.dismissUndo).toHaveBeenCalledTimes(1)
  })
})

describe('expense edits', () => {
  it('builds the body that puts an expense back as it was', () => {
    expect(expenseRestoreBody(EXPENSE)).toEqual({
      date: '2026-12-01', category: 'Food', subcategory: 'Snacks', description: 'Milk', amount: 12.5, quantity: 2, unit: 'L',
      shop: 'ICA', brand: 'Arla', currency: 'SEK', group_id: 3, covers_from: '2026-12-01', covers_to: '2026-12-03',
    })
    expect(expenseRestoreBody({ ...EXPENSE, group_id: null, covers_from: undefined, covers_to: undefined })).toMatchObject({
      group_id: null, covers_from: null, covers_to: null,
    })
  })

  it('offers to undo a saved edit and restores the original values', async () => {
    const loadAll = vi.fn(async () => {})
    const offerUndo = vi.fn()
    const { result } = renderHook(() => useExpenseHandlers(loadAll, vi.fn(), offerUndo))

    act(() => result.current.startEdit(EXPENSE))
    act(() => result.current.setEditForm((f) => ({ ...f, category: 'Snacks', amount: '99' })))
    await act(async () => {
      await result.current.saveEdit(7)
    })

    expect(client.updateExpense).toHaveBeenCalledWith(7, expect.objectContaining({ category: 'Snacks', amount: 99 }))
    expect(offerUndo).toHaveBeenCalledWith('Expense updated.', expect.any(Function))

    client.updateExpense.mockClear()
    await act(async () => {
      await offerUndo.mock.calls[0][1]()
    })
    expect(client.updateExpense).toHaveBeenCalledWith(7, expenseRestoreBody(EXPENSE))
  })

  it('offers nothing when the edit fails', async () => {
    client.updateExpense.mockRejectedValueOnce(new Error('boom'))
    const offerUndo = vi.fn()
    const setError = vi.fn()
    const { result } = renderHook(() => useExpenseHandlers(vi.fn(async () => {}), setError, offerUndo))

    act(() => result.current.startEdit(EXPENSE))
    await act(async () => {
      await result.current.saveEdit(7)
    })

    expect(setError).toHaveBeenCalledWith('boom')
    expect(offerUndo).not.toHaveBeenCalled()
  })

  it('offers to undo an edit-together with what the server said it replaced', async () => {
    const previous = [{ id: 1, values: { category: 'Old' } }, { id: 2, values: { category: 'Older' } }]
    client.bulkUpdateExpenses.mockResolvedValueOnce({ updated: 2, previous })
    const loadAll = vi.fn(async () => {})
    const offerUndo = vi.fn()
    const { result } = renderHook(() => useExpenseHandlers(loadAll, vi.fn(), offerUndo))

    await act(async () => {
      await result.current.handleBulkUpdate({ ids: [1, 2], changes: { category: 'New' } })
    })
    expect(offerUndo).toHaveBeenCalledWith('Updated 2 expenses.', expect.any(Function))

    loadAll.mockClear()
    await act(async () => {
      await offerUndo.mock.calls[0][1]()
    })
    expect(client.bulkRestoreExpenses).toHaveBeenCalledWith(previous)
    expect(loadAll).toHaveBeenCalled()
  })

  it('offers nothing when the edit-together changed nothing', async () => {
    client.bulkUpdateExpenses.mockResolvedValueOnce({ updated: 0 })
    const offerUndo = vi.fn()
    const { result } = renderHook(() => useExpenseHandlers(vi.fn(async () => {}), vi.fn(), offerUndo))

    await act(async () => {
      await result.current.handleBulkUpdate({ filters: {}, changes: { category: 'New' } })
    })

    expect(offerUndo).not.toHaveBeenCalled()
  })
})

describe('income edits', () => {
  const ROW = { id: 4, date: '2026-12-01', source: 'Salary', note: 'Dec', amount: '30000.00', currency: 'SEK' }

  it('offers to undo an edited entry, but not a new one', async () => {
    const offerUndo = vi.fn()
    const loadAll = vi.fn(async () => {})
    const { result } = renderHook(() => useIncomeHandlers(loadAll, vi.fn(), offerUndo))

    act(() => result.current.startEditIncome(ROW))
    act(() => result.current.setIncomeForm((f) => ({ ...f, amount: '31000' })))
    await act(async () => {
      await result.current.handleAddIncome({ preventDefault() {} })
    })
    expect(client.updateIncome).toHaveBeenCalledWith(4, expect.objectContaining({ amount: 31000 }))
    expect(offerUndo).toHaveBeenCalledWith('Income updated.', expect.any(Function))

    client.updateIncome.mockClear()
    await act(async () => {
      await offerUndo.mock.calls[0][1]()
    })
    expect(client.updateIncome).toHaveBeenCalledWith(4, { date: '2026-12-01', amount: 30000, source: 'Salary', note: 'Dec', currency: 'SEK' })

    offerUndo.mockClear()
    act(() => result.current.setIncomeForm({ date: '2026-12-02', source: 'Gift', note: '', amount: '50', currency: '' }))
    await act(async () => {
      await result.current.handleAddIncome({ preventDefault() {} })
    })
    expect(client.createIncome).toHaveBeenCalled()
    expect(offerUndo).not.toHaveBeenCalled()
  })
})
