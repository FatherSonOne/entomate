import { useEffect, useState } from 'react'

/** Keep the last successful result through a transient network failure. */
export default function useBotRoomData(load) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let active = true
    let timer
    const update = async () => {
      let retry = true
      try {
        const next = await load()
        if (active) { setData(next); setError(null) }
      } catch (err) {
        if (!active) return
        const status = err?.response?.status
        if ([400, 401, 403, 404].includes(status)) {
          retry = false
          setData(null)
          setError('This workspace could not open the requested bot view.')
        } else setError('Could not refresh. Retrying…')
      } finally {
        if (active && retry) timer = window.setTimeout(update, 4000)
      }
    }
    void update()
    return () => { active = false; window.clearTimeout(timer) }
  }, [load])
  return { data, error }
}
