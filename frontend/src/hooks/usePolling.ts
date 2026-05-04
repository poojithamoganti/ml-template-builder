import { useEffect, useRef, useCallback } from 'react'
import { getStatus, getTemplate } from '../api/client'
import { useStore } from './useStore'

const INTERVAL_MS = 2500

export function usePolling(sessionId: string | null) {
  const { status, setStatus, setTemplate } = useStore()
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const poll = useCallback(async () => {
    if (!sessionId) return
    try {
      const s = await getStatus(sessionId)
      setStatus(s)

      if (s.status === 'done') {
        stop()
        const template = await getTemplate(sessionId)
        setTemplate(template)
      } else if (s.status === 'awaiting_human' || s.status === 'awaiting_validation' || s.status === 'failed') {
        stop()
      }
    } catch (err) {
      console.error('polling error', err)
    }
  }, [sessionId, setStatus, setTemplate, stop])

  useEffect(() => {
    if (!sessionId) return
    if (status === 'done' || status === 'failed') return

    poll() // immediate first call
    timerRef.current = setInterval(poll, INTERVAL_MS)
    return stop
  }, [sessionId, poll, stop, status])

  return { stop }
}
