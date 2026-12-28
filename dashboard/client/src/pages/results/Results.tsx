import { seriesLabel } from '../../shared/presentation'
import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Alert, Button, Empty, Flex, Select, Spin, Tabs, Tooltip, Typography } from 'antd'
import type { Series } from '../../shared/api'
import { readNotes } from '../../shared/notes'
import type { Analysis } from './analysis'
import { Files, fileUrl } from './Files'
import { Metrics } from './Metrics'
import { Pairs } from './Pairs'
import './results.css'

type Actions = {
  openLog: (id: string, run?: string) => void
  analyze: (id: string) => void
}

const sections = ['Метрики', 'Парные сравнения', 'Отчёт и файлы']

// Read one analysis on selection and discard stale responses.
function Detail({ id, openLog, analyze }: { id: string } & Actions) {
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
        <Alert
          type="warning"
          showIcon
          title={
            <Flex wrap align="center" justify="space-between" gap="small">
              <span>Ошибка анализа. Файлы могут содержать прежние результаты.</span>
              <Button onClick={() => analyze(id)}>Повторить анализ</Button>
            </Flex>
          }
        />
      )}
      <Tabs
        styles={{ header: { marginBottom: 0 } }}
        activeKey={section}
        onChange={setSection}
        items={sections.map((label) => ({ key: label, label }))}
      />
      {section === sections[0] &&
        (data.runs.length ? (
          <Metrics id={id} runs={data.runs} openLog={openLog} />
        ) : (
          <Empty description="Для этой серии ещё нет данных анализа." />
        ))}
      {section === sections[1] && <Pairs pairs={data.pairs} />}
      {section === sections[2] && <Files files={data.files} id={id} />}
    </>
  )
}

// Display the series list maintained by the dashboard monitor.
export default function Results({
  id, history, onSelect, openLog, analyze,
}: { id?: string; history: Series[]; onSelect: (id: string) => void } & Actions) {
  if (!history.length && !id) return <Empty description="Сохранённых серий пока нет." />
  const current = id === undefined ? history[0] : history.find((series) => series.id === id)
  const selector = (
    <Select
      aria-label="Серия"
      placeholder="Выберите серию"
      value={current?.id ?? null}
      onChange={onSelect}
      style={{ width: 'min(320px, 100%)' }}
      options={history.map((series) => {
        const name = readNotes(series.id).name
        return { value: series.id, title: series.id, label: [name, seriesLabel(series.id)].filter(Boolean).join(' · ') }
      })}
    />
  )

  if (!current)
    return (
      <Flex vertical gap="middle">
        {selector}
        <Alert type="warning" showIcon title={`Серия ${seriesLabel(id ?? '')} не найдена в истории.`} />
      </Flex>
    )

  return (
    <div className="results-view">
      <Flex align="center" wrap gap="small">
        {selector}
        <Typography.Text copyable={{ text: current.id }}>ID</Typography.Text>
        <Typography.Text copyable>{`results/main/${current.id}`}</Typography.Text>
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
      <Detail id={current.id} key={current.id} openLog={openLog} analyze={analyze} />
    </div>
  )
}
