import { describe, it, expect } from 'vitest'
import { itemsToEdit } from '../billGroups.js'

const BILL = { id: 5, shop: 'ICA SUPERMARKE', amount: '355.00' }
const line = (over = {}) => ({ id: 1, description: 'ICA SUPERMARKE', shop: 'ICA Värnhem', amount: '355.00', ...over })

describe('itemsToEdit', () => {
  it('leaves out a single line that is the whole receipt named after the shop', () => {
    expect(itemsToEdit([line()], BILL)).toEqual([])
  })

  it('also recognises it by the line\'s own shop, ignoring case and spaces', () => {
    expect(itemsToEdit([line({ description: ' ica värnhem ' })], BILL)).toEqual([])
  })

  it('keeps a real single item, even at the full amount', () => {
    const milk = line({ description: 'Milk' })
    expect(itemsToEdit([milk], BILL)).toEqual([milk])
  })

  it('keeps a shop-named line whose amount is not the receipt total', () => {
    const l = line({ amount: '120.00' })
    expect(itemsToEdit([l], BILL)).toEqual([l])
  })

  it('never touches a bill that already has several items', () => {
    const rows = [line(), line({ id: 2, description: 'Avocado', amount: '24.00' })]
    expect(itemsToEdit(rows, BILL)).toBe(rows)
  })

  it('handles an empty list', () => {
    expect(itemsToEdit([], BILL)).toEqual([])
  })
})
