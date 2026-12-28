export type Notes = { name: string; notes: string }

// Keep annotations private to this browser and separate from measurement files.
export function readNotes(id: string): Notes {
  try {
    const saved = JSON.parse(localStorage.getItem('series:' + id) || 'null')
    if (typeof saved?.name === 'string' && typeof saved.notes === 'string')
      return { name: saved.name, notes: saved.notes }
  } catch {
    // Browsers can deny local storage access.
  }
  return { name: '', notes: '' }
}
