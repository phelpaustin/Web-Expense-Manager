import { useEffect, useRef, useState } from 'react'
import { fetchOverviewCharts } from './api/client.js'

// The trend and cash flow with some categories left out. With nothing excluded it does not fetch:
// the page already has the full numbers from the dashboard.
export function useOverviewCharts({ excluded, scope, spaceIds, refreshKey }) {
  const [state, setState] = useState({ data: null, error: null, key: null })
  const latest = useRef(0)
  const idsKey = (spaceIds || []).join(',')
  const excludedKey = JSON.stringify([...excluded].sort())
  const active = excluded.length > 0

  useEffect(() => {
    if (!active) return undefined
    const request = ++latest.current
    fetchOverviewCharts({ exclude: excluded, scope, spaceIds })
      .then((data) => {
        if (request === latest.current) setState({ data, error: null, key: excludedKey })
      })
      .catch((err) => {
        if (request === latest.current) setState({ data: null, error: err.message, key: excludedKey })
      })
    return () => { latest.current += 1 }
  }, [active, excludedKey, scope, idsKey, refreshKey])

  if (!active) return { active: false, data: null, error: null, loading: false }
  const ready = state.key === excludedKey
  return { active: true, data: ready ? state.data : null, error: ready ? state.error : null, loading: !ready }
}
