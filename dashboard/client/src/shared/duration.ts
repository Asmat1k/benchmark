// Keep time limits exact for configurations with fractional minutes.
export function duration(seconds: number) {
  if (seconds % 3600 === 0) return seconds / 3600 + ' ч'
  return seconds % 60 === 0 ? seconds / 60 + ' мин' : seconds + ' с'
}

// Round the planned collection time up to a whole second.
export function estimate(seconds: number) {
  const total = Math.ceil(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const rest = total % 60
  return [hours && hours + ' ч', minutes && minutes + ' мин', rest && rest + ' с'].filter(Boolean).join(' ')
}
