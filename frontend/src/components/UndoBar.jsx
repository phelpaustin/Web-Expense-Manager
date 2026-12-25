import { useEffect } from 'react'

const OFFER_MS = 60_000
const DONE_MS = 4_000

// The bar that follows an edit: what changed, and a button to take it back.
export default function UndoBar({ undo }) {
  const { pending, busy, undo: onUndo, dismissUndo } = undo
  const id = pending?.id
  const kind = pending?.kind

  useEffect(() => {
    if (id === undefined) return undefined
    const timer = setTimeout(dismissUndo, kind === 'done' ? DONE_MS : OFFER_MS)
    return () => clearTimeout(timer)
  }, [id, kind, dismissUndo])

  if (!pending) return null
  return (
    <div className="undo-bar" role="status" data-testid="undo-bar">
      <span>{pending.label}</span>
      {pending.kind === 'offer' && (
        <button type="button" className="undo-bar-btn" disabled={busy} onClick={onUndo}>
          {busy ? 'Undoing…' : 'Undo'}
        </button>
      )}
      <button type="button" className="undo-bar-close" aria-label="Dismiss" onClick={dismissUndo}>
        ✕
      </button>
    </div>
  )
}
