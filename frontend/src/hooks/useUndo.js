import { useCallback, useRef, useState } from 'react'

// "Undo" for the last edit. A handler calls offerUndo(label, run) after a change was saved; `run`
// puts the old values back (and reloads what it touched). Only the latest edit can be undone, and
// the offer goes away after a while, when dismissed, or once it has been used.
//   pending:  null, { id, label, kind: 'offer' } or { id, label, kind: 'done' }
//   revision: goes up after each undo, so a page that keeps its own list can re-fetch it
export function useUndo(setError) {
  const [pending, setPending] = useState(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const runRef = useRef(null)
  const idRef = useRef(0)

  const offerUndo = useCallback((label, run) => {
    runRef.current = run
    idRef.current += 1
    setPending({ id: idRef.current, label, kind: 'offer' })
  }, [])

  const dismissUndo = useCallback(() => {
    runRef.current = null
    setPending(null)
  }, [])

  const undo = useCallback(async () => {
    const run = runRef.current
    if (!run) return
    runRef.current = null
    setBusy(true)
    try {
      await run()
      idRef.current += 1
      setPending({ id: idRef.current, label: 'Change undone.', kind: 'done' })
    } catch (err) {
      setPending(null)
      setError?.(`Could not undo: ${err.message}`)
    } finally {
      setBusy(false)
      setRevision((n) => n + 1)
    }
  }, [setError])

  return { pending, busy, revision, offerUndo, undo, dismissUndo }
}
