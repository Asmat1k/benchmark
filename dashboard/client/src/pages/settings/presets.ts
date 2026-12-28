import { parse, parseDocument } from 'yaml'

export const presets = [
  { id: 'quick', title: 'Быстрый тест', detail: 'Один блок WS и WT-S, добавленный RTT 20 мс, без потерь.' },
  { id: 'main', title: 'Основной эксперимент', detail: 'Вернуть все значения по умолчанию из benchmark.yaml.' },
  { id: 'loss', title: 'Высокие потери', detail: 'Добавленный RTT 20 и 80 мс, потери 5% в каждом направлении.' },
] as const

export type Preset = (typeof presets)[number]

// Ignore comments and mapping order while preserving profile and transport order.
export function presetKey(source: string, id?: Preset['id']) {
  try {
    const text = id ? presetSource(source, id) : source
    return JSON.stringify(parse(text, { maxAliasCount: 0 }), (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
        : value,
    )
  } catch {
    return undefined
  }
}

// Build an editable draft from the template without changing any saved file.
export function presetSource(template: string, id: Preset['id']) {
  if (id === 'main') return template
  const draft = parseDocument(template)
  const quickBudgetSeconds = 15 * 60
  if (id === 'quick') {
    draft.setIn(['experiment', 'modes'], ['WS', 'WT-S'])
    draft.setIn(['experiment', 'sessions'], 1)
    draft.setIn(['experiment', 'blocks_per_profile'], 1)
    draft.setIn(['execution', 'series_budget_seconds'], quickBudgetSeconds)
    draft.setIn(['network', 'profiles'], [{ id: 'r20p0', delay_ms: 10, loss_pct: 0 }])
  } else {
    draft.setIn(['network', 'profiles'], [
      { id: 'r20p5', delay_ms: 10, loss_pct: 5 },
      { id: 'r80p5', delay_ms: 40, loss_pct: 5 },
    ])
  }
  return draft.toString({ lineWidth: 0 })
}
