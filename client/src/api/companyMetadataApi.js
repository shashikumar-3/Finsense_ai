const base = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000'
export async function fetchCompanyMetadata(symbol) {
  const response = await fetch(`${base}/api/company-metadata/${encodeURIComponent(symbol)}`, { signal: AbortSignal.timeout(95000) })
  if (!response.ok) throw new Error('Company metadata is temporarily unavailable.')
  return response.json()
}
