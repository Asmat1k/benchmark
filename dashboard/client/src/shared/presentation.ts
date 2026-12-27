export const colors: Record<string, string> = { WS: '#3977e9', 'WT-S': '#e58a29', 'WT-D': '#10a783' }

// Expand benchmark profile IDs while preserving custom names.
export function profileLabel(id: string) {
  const match = /^r([\d.]+)p([\d.]+)$/.exec(id)
  return match ? `${match[1]} мс · ${match[2]}%` : id
}
