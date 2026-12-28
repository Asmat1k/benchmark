import { Tag } from 'antd'
import type { Series } from './api'

const colors = {
  'Ошибка анализа': 'red',
  'С ошибками': 'volcano',
  'Завершена': 'green',
  'Не завершена': 'orange',
  'Подготовлена': 'blue',
}

// Classify inactive series independently of report availability.
export function seriesState(series: Series) {
  if (series.analysis_failed) return 'Ошибка анализа'
  if (series.failed) return 'С ошибками'
  if (series.total && series.finished === series.total) return 'Завершена'
  return series.started_utc ? 'Не завершена' : 'Подготовлена'
}

// Keep the same status wording and colors across archive views.
export function SeriesStatus({ series }: { series: Series }) {
  const state = seriesState(series)

  return <Tag color={colors[state]}><strong>{state}{state === 'С ошибками' && ' · ' + series.failed}</strong></Tag>
}
