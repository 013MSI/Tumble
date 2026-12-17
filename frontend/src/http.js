// The one fetch wrapper for the Tumble API. In development Vite proxies /api to Flask
// (see vite.config.js), so requests stay on the page's own origin. Set VITE_API_URL to
// call another server. Plain Node has no import.meta.env, hence the optional chaining.
const API_URL = import.meta.env?.VITE_API_URL || ''

export async function request(path, { method = 'GET', body, headers, fallbackError = 'Request failed' } = {}) {
  let response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the server. Is the backend running?')
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || fallbackError)
    error.status = response.status
    error.code = data.code
    throw error
  }
  return data
}
