import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Alert, Button, Empty, Flex, Select, Spin, Tabs, Tooltip, Typography } from 'antd'
import type { Analysis, Series } from './analysis'
import { Files, fileUrl } from './Files'
import { Metrics } from './Metrics'
import { Pairs } from './Pairs'
import './results.css'

const sections = ['Метрики', 'Парные сравнения', 'Отчёт и файлы']

// Read one analysis on selection and discard stale responses.
function Detail({ id }: { id: string }) {
  const [data, setData] = useState<Analysis>()
  const [error, setError] = useState(false)
  const [section, setSection] = useState(sections[0])
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/results?' + new URLSearchParams({ id }), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.json()
      })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [id])
  if (error) return <Alert type="error" title="Не удалось прочитать результаты серии." />
  if (!data) return <Spin />
  return (
    <>
      {data.exit_code != null && data.exit_code !== 0 && (
        <Alert type="warning" showIcon title="Ошибка анализа. Файлы могут содержать прежние результаты." />
      )}
      <Tabs
        activeKey={section}
        onChange={setSection}
        items={sections.map((label) => ({ key: label, label }))}
      />
      {section === sections[0] &&
        (data.runs.length ? (
          <Metrics runs={data.runs} />
        ) : (
          <Empty description="Для этой серии ещё нет данных анализа." />
        ))}
      {section === sections[1] && <Pairs pairs={data.pairs} />}
      {section === sections[2] && <Files files={data.files} id={id} />}
    </>
  )
}

// Suspend all analysis requests while a measurement is active.
export default function Results({ id, busy }: { id?: string; busy?: boolean }) {
  const [history, setHistory] = useState<Series[]>()
  const [selected, setSelected] = useState(id)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (busy) return
    const controller = new AbortController()
    fetch('/api/history', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.json()
      })
      .then(setHistory)
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [busy])
  if (busy) return <Alert showIcon type="info" title="Результаты откроются, когда стенд освободится." />
  if (error) return <Alert type="error" title="Не удалось открыть историю серий." />
  if (!history) return <Spin />
  if (!history.length) return <Empty description="Сохранённых серий пока нет." />
  const current = history.find((series) => series.id === selected) ?? history[0]
  return (
    <div className="results-view">
      <Flex align="center" wrap gap="middle">
        <Select
          aria-label="Серия"
          value={current.id}
          onChange={setSelected}
          style={{ width: 'min(320px, 100%)' }}
          options={history.map((series) => ({ value: series.id }))}
        />
        <Typography.Text type="secondary">
          Успешно по данным контроллера {current.complete} из {current.total}
        </Typography.Text>
        {current.report && (
          <Tooltip title="Скачать отчёт о серии в формате Markdown">
            <Button
              download="report.md"
              href={fileUrl(current.id, 'report.md')}
              icon={<Download size={16} />}
            >
              Отчёт
            </Button>
          </Tooltip>
        )}
      </Flex>
      <Detail id={current.id} key={current.id} />
    </div>
  )
}
