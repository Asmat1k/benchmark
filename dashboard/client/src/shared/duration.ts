// Keep time limits exact for configurations with fractional minutes.
export function duration(seconds: number) {
  if (seconds % 3600 === 0) return seconds / 3600 + ' ч'
  return seconds % 60 === 0 ? seconds / 60 + ' мин' : seconds + ' с'
}
