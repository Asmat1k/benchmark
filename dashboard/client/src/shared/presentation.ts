export const colors: Record<string, string> = { WS: '#3977e9', 'WT-S': '#e58a29', 'WT-D': '#10a783' }

// Expand benchmark profile IDs while preserving custom names.
export function profileLabel(id: string) {
  const match = /^r([\d.]+)p([\d.]+)$/.exec(id)
  return match ? `${match[1]} мс · ${match[2]}%` : id
}

// Display the UTC timestamp embedded by prepare-experiment.sh in the browser's local time.
export function seriesLabel(id: string) {
  const match = /^final-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-\d+$/.exec(id)
  if (!match) return id
  const [, year, month, day, hour, minute, second] = match
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`)
  if (Number.isNaN(date.getTime())) return id
  return date.toLocaleDateString('ru-RU') + '_' + date.toLocaleTimeString('ru-RU')
}
