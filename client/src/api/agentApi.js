import { supabase } from '../lib/supabase'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000'

async function parseJson(response) {
  const contentType = response.headers.get('content-type') || ''
  const data = contentType.includes('application/json') ? await response.json() : null

  if (!response.ok) {
    throw new Error(data?.message || data?.error || 'Unable to reach the AI analyst service. Please try again.')
  }

  return data
}

export async function fetchAgentResponse(
  symbol,
  question,
  { refresh = false, includeNews = true, fast = false, history = [], signal = null, timeoutMs = 125000, onEvent } = {},
) {
  const { data, error: sessionError } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (sessionError || !token) throw new Error('Authentication is required.')

  const controller = new AbortController()
  const timeoutId = setTimeout(() => {
    controller.abort(new Error('AI analyst request timed out. Please try again.'))
  }, timeoutMs)

  const abort = () => controller.abort(signal.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })

  try {
    const response = await fetch(`${API_BASE_URL}/api/agent/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        symbol,
        question,
        refresh,
        includeNews,
        fast,
        stream: Boolean(onEvent),
        history: Array.isArray(history) ? history.slice(-12) : [],
      }),
      signal: controller.signal,
    })

    if (response.ok && response.headers.get('content-type')?.includes('application/x-ndjson')) {
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let completed = null
      try {
        while (true) {
          const { value, done } = await reader.read()
          buffer += decoder.decode(value, { stream: !done })
          const lines = buffer.split('\n'); buffer = lines.pop()
          for (const line of lines) {
            if (!line.trim()) continue
            const event = JSON.parse(line)
            if (event.type === 'error') throw new Error(event.message)
            if (event.type === 'complete') completed = event
            onEvent?.(event)
          }
          if (done) break
        }
      } finally { reader.releaseLock() }
      if (!completed?.answer) throw new Error('The response stream ended before completion. Please retry.')
      return completed
    }
    const data = await parseJson(response)
    const nested = data?.response && typeof data.response === 'object' ? data.response : null
    const answer = String(data?.answer ?? nested?.answer ?? '').trim()
    if (!answer) {
      throw new Error('The stock analyst returned an empty response. Please try again.')
    }
    return nested ? { ...data, ...nested, answer } : { ...data, answer }
  } catch (error) {
    if (error.name === 'AbortError' || controller.signal.aborted) {
      throw new Error(controller.signal.reason?.message || 'AI analyst request timed out. Please try again.')
    }
    throw error
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', abort)
  }
}
