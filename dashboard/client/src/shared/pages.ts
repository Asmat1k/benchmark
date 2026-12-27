export const pages = [
  'overview', 'settings', 'checks', 'experiment', 'results', 'terminal', 'monitoring', 'history', 'compare', 'help',
] as const
export type Page = (typeof pages)[number]

// Resolve local links without treating arbitrary hash text as a page or series.
export function route() {
  const [name, query] = location.hash.slice(1).split('?')
  const page = pages.find((item) => item === name) ?? 'overview'
  const params = new URLSearchParams(query)
  return {
    page,
    id: params.get('id') || undefined,
    run: params.get('run') || undefined,
    other: params.get('other') || undefined,
  }
}
