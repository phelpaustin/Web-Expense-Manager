// Group expense rows into purchases. Rows that belong to the same bill (source_bill_id) are one
// purchase, so two trips to the same shop on one day stay two purchases. Rows with no bill link
// (only seen before the server files them) fall back to the old same-day, same-shop guess; rows
// without a shop are never merged.
// Shared by the Spending page and the month detail window so both group the same way.
export function groupIntoBills(expenses) {
  const groups = []
  const indexByKey = new Map()
  for (const e of expenses) {
    const shop = (e.shop || '').trim()
    const key = e.source_bill_id
      ? `bill-${e.source_bill_id}`
      : shop
      ? `${e.date}::${shop}::${e.group_id ?? 'personal'}::${e.currency || 'SEK'}`
      : `single-${e.id}`
    let group = indexByKey.get(key)
    if (!group) {
      group = { key, date: e.date, shop, group_id: e.group_id, currency: e.currency || 'SEK', items: [] }
      indexByKey.set(key, group)
      groups.push(group)
    }
    group.items.push(e)
  }
  return groups
}

// One line's worth of a bill: its total (every item shares a currency, by the grouping key), summed in
// whole cents so amounts never pick up float noise.
export function billTotal(items) {
  const cents = items.reduce((sum, e) => sum + Math.round(Number(e.amount || 0) * 100), 0)
  return { currency: items[0].currency || 'SEK', total: cents / 100 }
}

// "Meat" when every item is in one category, otherwise "3 categories".
export function categorySummary(items) {
  const categories = new Set(items.map((e) => e.category || 'Uncategorized'))
  return categories.size === 1 ? [...categories][0] : `${categories.size} categories`
}

const sameName = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()

// The lines to load when the items of an already-filed bill are opened for editing. A purchase that
// was entered as ONE line for the whole receipt (named after the shop, carrying the bill's full
// amount) is the receipt total, not an item: loading it next to the real items would count the
// receipt twice. Saving replaces all of the bill's current lines, so leaving it out removes it.
export function itemsToEdit(existing, bill) {
  if (existing.length !== 1) return existing
  const [only] = existing
  const wholeReceipt = Math.round(Number(only.amount) * 100) === Math.round(Number(bill.amount) * 100)
  const namedAfterShop = sameName(only.description, bill.shop) || sameName(only.description, only.shop)
  return wholeReceipt && namedAfterShop ? [] : existing
}
