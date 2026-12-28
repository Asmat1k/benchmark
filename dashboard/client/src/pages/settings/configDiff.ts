import { parse } from 'yaml'

export type Change = { path: string; before?: string; after?: string }
type Profile = { id: string; delay_ms: number; loss_pct: number }
const profilesPath = 'network.profiles'

// Summarize a whole profile with its position in the corresponding list.
function summary(profile: Profile, index: number) {
  return `№${index + 1} · задержка ${profile.delay_ms} мс · потери ${profile.loss_pct}%`
}

// Match profiles by identity so insertions do not mark subsequent rows as edited.
function compareProfiles(before: Profile[], after: Profile[]): Change[] {
  const changes: Change[] = []
  const previous = new Map(before.map((profile) => [profile.id, profile]))
  const next = new Map(after.map((profile) => [profile.id, profile]))
  const oldOrder = [...previous.keys()].filter((id) => next.has(id))
  const newOrder = [...next.keys()].filter((id) => previous.has(id))
  if (oldOrder.some((id, index) => id !== newOrder[index])) {
    changes.push({ path: profilesPath, before: [...previous.keys()].join(' → '), after: [...next.keys()].join(' → ') })
  }
  for (const [index, profile] of before.entries()) {
    const path = profilesPath + '.' + profile.id
    const updated = next.get(profile.id)
    if (!updated) changes.push({ path, before: summary(profile, index) })
    else {
      for (const field of ['delay_ms', 'loss_pct'] as const) {
        if (profile[field] !== updated[field]) {
          changes.push({ path: path + '.' + field, before: String(profile[field]), after: String(updated[field]) })
        }
      }
    }
  }
  for (const [index, profile] of after.entries()) {
    if (!previous.has(profile.id)) changes.push({ path: profilesPath + '.' + profile.id, after: summary(profile, index) })
  }
  return changes
}

// Index validated YAML leaves independently of mapping order and formatting.
function parameters(source?: string) {
  const result = new Map<string, unknown>()
  // Keep ordered lists together while descending into nested sections.
  function visit(value: unknown, path: string) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, item] of Object.entries(value)) visit(item, path ? path + '.' + key : key)
    } else result.set(path, value)
  }
  if (source) visit(parse(source, { maxAliasCount: 0 }), '')
  return result
}

// Format scalar lists without JSON punctuation.
function display(value: unknown) {
  return Array.isArray(value) ? value.join(', ') || '[]' : JSON.stringify(value)
}

// Include additions and removals when comparing a validated draft with its original.
export function configDiff(before: string | undefined, after: string): Change[] {
  const previous = parameters(before)
  const next = parameters(after)
  const changes: Change[] = []
  for (const path of new Set([...previous.keys(), ...next.keys()])) {
    const from = previous.get(path)
    const to = next.get(path)
    if (path === profilesPath) {
      changes.push(...compareProfiles((from ?? []) as Profile[], (to ?? []) as Profile[]))
    } else if (display(from) !== display(to)) {
      changes.push({ path, before: display(from), after: display(to) })
    }
  }
  return changes
}
