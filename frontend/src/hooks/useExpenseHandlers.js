import { useState } from 'react'
import { createExpense, createExpensesBulk, updateExpense, deleteExpense, exportExpenses, bulkUpdateExpenses, bulkCopyExpenses, bulkRestoreExpenses } from '../api/client.js'
import { EXPENSE_PARTS } from './useAppData.js'

const EMPTY_FORM = {
  date: '',
  category: '',
  subcategory: '',
  description: '',
  amount: '',
  quantity: '1',
  unit: 'Count',
  shop: '',
  brand: '',
  currency: '', // '' = let the server default it (space currency, else base currency)
  trip_id: '',
  group_id: '',
}

// A positive finite number, or null. Guards against sending NaN (which JSON turns into null).
export function positiveAmount(value) {
  const n = parseFloat(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

// What an edit sends to put an expense back as it was (every field the single-edit form can change,
// plus the brand and trip days it leaves alone).
export function expenseRestoreBody(expense) {
  return {
    date: expense.date,
    category: expense.category,
    subcategory: expense.subcategory || '',
    description: expense.description || '',
    amount: Number(expense.amount),
    quantity: Number(expense.quantity ?? 1) || 1,
    unit: expense.unit || 'Count',
    shop: expense.shop || '',
    brand: expense.brand || '',
    currency: expense.currency || undefined,
    group_id: expense.group_id ?? null,
    covers_from: expense.covers_from ?? null,
    covers_to: expense.covers_to ?? null,
  }
}

// offerUndo(label, run) is optional: it shows the "Undo" bar after a saved edit.
export function useExpenseHandlers(loadAll, setError, offerUndo) {
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState(EMPTY_FORM)
  // The expense as it was when its edit began, for Undo.
  const [editOriginal, setEditOriginal] = useState(null)

  async function handleAdd(e) {
    e.preventDefault()
    const amount = positiveAmount(form.amount)
    if (amount === null) {
      setError('Enter an amount greater than zero')
      return
    }
    setSaving(true)
    try {
      await createExpense({
        date: form.date,
        category: form.category,
        subcategory: form.subcategory,
        description: form.description,
        amount,
        quantity: parseFloat(form.quantity) || 1,
        unit: form.unit || 'Count',
        shop: form.shop,
        brand: form.brand,
        currency: form.currency || undefined,
        trip_id: form.trip_id ? parseInt(form.trip_id, 10) : null,
        group_id: form.group_id ? parseInt(form.group_id, 10) : null,
      })
      setForm(EMPTY_FORM)
      await loadAll(EXPENSE_PARTS)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id) {
    try {
      await deleteExpense(id)
      await loadAll(EXPENSE_PARTS)
    } catch (err) {
      setError(err.message)
    }
  }

  // billId: the bill these items itemise (replaces its single total-only expense, if any).
  // options.replace: the bill was already itemised and these items replace its current ones.
  async function handleAddBill(items, billId, options) {
    await createExpensesBulk(items, billId, options)
    await loadAll(EXPENSE_PARTS)
  }

  function handleExport(format) {
    return exportExpenses(format).catch((err) => setError(err.message))
  }

  // Same changes on many expenses at once. Throws on failure so the page can show it where the
  // person is working; nothing has changed if it does (the server applies all or nothing).
  async function handleBulkUpdate(body) {
    const result = await bulkUpdateExpenses(body)
    await loadAll(EXPENSE_PARTS)
    const previous = result.previous || []
    if (offerUndo && previous.length > 0) {
      offerUndo(`Updated ${result.updated} expense${result.updated === 1 ? '' : 's'}.`, async () => {
        await bulkRestoreExpenses(previous)
        await loadAll(EXPENSE_PARTS)
      })
    }
    return result
  }

  async function handleBulkCopy(body) {
    const result = await bulkCopyExpenses(body)
    await loadAll(EXPENSE_PARTS)
    return result
  }

  function startEdit(expense) {
    setEditingId(expense.id)
    setEditOriginal(expense)
    setEditForm({
      date: expense.date,
      category: expense.category,
      subcategory: expense.subcategory || '',
      description: expense.description,
      amount: String(expense.amount),
      quantity: String(expense.quantity ?? 1),
      unit: expense.unit || 'Count',
      shop: expense.shop || '',
      currency: expense.currency || '',
      group_id: expense.group_id ? String(expense.group_id) : '',
    })
  }

  function cancelEdit() {
    setEditingId(null)
    setEditOriginal(null)
    setEditForm(EMPTY_FORM)
  }

  async function saveEdit(id) {
    const amount = positiveAmount(editForm.amount)
    if (amount === null) {
      setError('Enter an amount greater than zero')
      return
    }
    try {
      await updateExpense(id, {
        date: editForm.date,
        category: editForm.category,
        subcategory: editForm.subcategory,
        description: editForm.description,
        amount,
        quantity: parseFloat(editForm.quantity) || 1,
        unit: editForm.unit || 'Count',
        shop: editForm.shop,
        currency: editForm.currency || undefined,
        group_id: editForm.group_id ? parseInt(editForm.group_id, 10) : null,
      })
      const original = editOriginal && editOriginal.id === id ? editOriginal : null
      cancelEdit()
      await loadAll(EXPENSE_PARTS)
      if (offerUndo && original) {
        offerUndo('Expense updated.', async () => {
          await updateExpense(id, expenseRestoreBody(original))
          await loadAll(EXPENSE_PARTS)
        })
      }
    } catch (err) {
      setError(err.message)
    }
  }

  return {
    form,
    setForm,
    saving,
    editingId,
    editForm,
    setEditForm,
    handleAdd,
    handleDelete,
    handleAddBill,
    handleExport,
    handleBulkUpdate,
    handleBulkCopy,
    startEdit,
    cancelEdit,
    saveEdit,
  }
}
