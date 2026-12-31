import { useEffect, useState } from 'react'

const PREFIX = 'finsense.chat.'
function read(key) {
  try {
    const messages = JSON.parse(sessionStorage.getItem(key) || '[]')
    return Array.isArray(messages) ? messages.filter(item => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string').slice(-24) : []
  } catch { return [] }
}
export function clearConversationHistory() {
  try {
  for (let index = sessionStorage.length - 1; index >= 0; index--) {
    const key = sessionStorage.key(index)
    if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key)
  }
  } catch { /* Storage restrictions must not prevent secure sign-out. */ }
}
export function useConversationHistory(userId, symbol) {
  const key = userId ? `${PREFIX}${userId}.${symbol}` : null
  const [state, setState] = useState(() => ({ key, messages: key ? read(key) : [] }))
  useEffect(() => { setState({ key, messages: key ? read(key) : [] }) }, [key])
  const messages = state.key === key ? state.messages : []
  const setMessages = update => setState(previous => {
    const current = previous.key === key ? previous.messages : []
    return { key, messages: typeof update === 'function' ? update(current) : update }
  })
  useEffect(() => {
    if (key && state.key === key) {
      try { sessionStorage.setItem(key, JSON.stringify(state.messages.slice(-24))) } catch { /* Chat remains usable if browser storage is disabled. */ }
    }
  }, [key, state])
  return [messages, setMessages]
}
