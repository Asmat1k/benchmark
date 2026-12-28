import { seriesLabel } from '../../shared/presentation'
import { useEffect, useRef, useState } from 'react'
import { Alert, App, Button, Card, Checkbox, Flex, Input, Select, Tooltip, Typography } from 'antd'
import { Job, Series, Detail, request } from '../../shared/api'
const logLimit = 200000
const logInterval = 5000
const failure = /\b(error|fatal|panic|failed|exception|timeout|traceback)\b|ошибк/i
const warning = /\bwarn(ing)?\b|предупреждение/i

// Explain frequent controller messages without guessing the cause.
function explain(line: string) {
  if (/measurement timeout/i.test(line)) return 'Прогон превысил лимит времени. Проверьте последние сообщения браузера и сервера.'
  if (/no space left/i.test(line)) return 'Закончилось место. Проверьте свободное место на хосте и в Docker.'
  if (/connection refused/i.test(line)) return 'Соединение отклонено. Проверьте доступность сервера и сетевой маршрут.'
  return ''
}

// Follow one bounded output stream as long as its tab is visible.
export default function Terminal({
  initial,
  busy,
  job,
  history,
  active,
}: {
  initial?: { series: string; run?: string }
  busy: boolean
  job: Job | null
  history: Series[]
  active: string | null
}) {
  const { notification } = App.useApp()
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [id, select] = useState(initial?.series || active || job?.series || '')
  const [file, setFile] = useState(initial?.run ? 'execution-logs/' + initial.run + '.stderr.log' : 'overnight.log')
  const [detail, setDetail] = useState<Detail>()
  const [query, filter] = useState('')
  const [output, write] = useState('')
  const [readError, setReadError] = useState('')
  const retry = useRef<(() => void) | null>(null)
  const [follow, toggle] = useState(true)
  const box = useRef<HTMLPreElement>(null)

  const missing = !!id && !busy && !history.some((item) => item.id === id)

  useEffect(() => {
    if (!id || missing) return

    let cancelled = false
    request('progress?id=' + encodeURIComponent(id))
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch((error) => { if (!cancelled) notification.error({ key: 'terminal-error', title: error.message }) })

    return () => {
      cancelled = true
    }
  }, [id, missing])

  useEffect(() => {
    if (missing) return

    let offset: number | undefined
    let cancelled = false
    let inFlight = false
    let timer: number
    write('')

    // Fetch only bytes appended since the previous read.
    async function read() {
      clearTimeout(timer)
      if (inFlight) return
      if (!document.hidden) {
        inFlight = true
        setReadError('')
        const params = new URLSearchParams()
        if (id) {
          params.set('id', id)
          params.set('name', file)
        }

        if (offset !== undefined) params.set('offset', String(offset))

        try {
          const chunk = await request('log?' + params)
          if (cancelled) return
          offset = chunk.offset
          if (chunk.text) write((old) => (old + chunk.text).slice(-logLimit))
          if (!chunk.text && !active && job?.exit !== null) return
          if (chunk.text && !active && job?.exit !== null) {
            timer = window.setTimeout(read, 0)
            return
          }
        } catch (error) {
          if (cancelled) return
          if (error instanceof TypeError) {
            setReadError('Не удалось загрузить журнал. Повторим попытку автоматически.')
            timer = window.setTimeout(read, logInterval)
          } else {
            setReadError(error instanceof Error ? error.message : 'Не удалось прочитать журнал.')
          }
          return
        } finally {
          inFlight = false
        }
      }

      if (!cancelled) timer = window.setTimeout(read, active ? logInterval : 1000)
    }

    retry.current = read
    setReadError('')
    read()

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [id, file, job?.started, job?.exit, active, missing])

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [output, follow, query])

  const files = [
    'overnight.log',
    'analysis.stdout.log',
    'analysis.stderr.log',
    ...(detail?.id === id
      ? detail.runs.flatMap((run) =>
          ['stdout', 'stderr'].map((stream) => 'execution-logs/' + run.run_id + '.' + stream + '.log'),
        )
      : []),
  ]
  const term = query.toLowerCase()
  const lines = output.split('\n').filter((line) =>
    (!errorsOnly || failure.test(line)) && line.toLowerCase().includes(term),
  )

  const errors = lines.filter((line) => failure.test(line))
  const hint = errors.map(explain).find(Boolean)
  const download = new URLSearchParams(id ? { id, name: file } : { name: 'command.log' })

  // Stop following output before moving to a specific error.
  function jump(last: boolean) {
    toggle(false)
    const nodes = box.current?.querySelectorAll('.log-error')
    nodes?.[last ? nodes.length - 1 : 0]?.scrollIntoView({ block: 'center' })
  }

  if (missing) return (
    <Alert type="warning" title="Серия не найдена в истории."
      action={<Button onClick={() => select('')}>Последняя команда</Button>} />
  )

  return (
    <Card className="journal">
      <Flex wrap gap="small">
        <Select
          aria-label="Источник"
          style={{ flex: '1 1 240px', minWidth: 0 }}
          value={id}
          onChange={(value) => {
            select(value)
            setFile('overnight.log')
          }}
          options={[
            { value: '', label: 'Последняя команда' },
            ...history.map((item) => ({ value: item.id, label: seriesLabel(item.id), title: item.id })),
          ]}
        />
        {id && (
          <Select
            aria-label="Журнал"
            style={{ flex: '1 1 280px', minWidth: 0 }}
            showSearch
            value={file}
            onChange={setFile}
            options={files.map((value) => ({ value, label: value }))}
          />
        )}
        <Input.Search
          style={{ flex: '1 1 210px', minWidth: 0 }}
          placeholder="Фильтр строк"
          allowClear
          onChange={(event) => filter(event.target.value)}
        />
        <Tooltip title="Показывать новые строки сразу. Отключите, чтобы читать предыдущие.">
          <Button type={follow ? 'primary' : 'default'} onClick={() => toggle(!follow)}>
            Автопрокрутка
          </Button>
        </Tooltip>
      </Flex>
      <Flex wrap gap="small" align="center">
        <Checkbox checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)}>
          Только ошибки ({errors.length})
        </Checkbox>
        <Button disabled={!errors.length} onClick={() => jump(false)}>Первая ошибка</Button>
        <Button disabled={!errors.length} onClick={() => jump(true)}>Последняя ошибка</Button>
        <Button disabled={busy || !output} href={'/api/file?' + download} download={id ? file.split('/').pop() : 'command.log'}>
          Скачать журнал
        </Button>
        <Typography.Text type="secondary">Строк по фильтру — {output ? lines.length : 0}</Typography.Text>
      </Flex>
      {hint && <div>{hint}</div>}
      {readError && (
        <Alert type="warning" showIcon title={readError}
          action={<Button size="small" onClick={() => retry.current?.()}>Повторить</Button>} />
      )}
      <pre ref={box} className="console">
        {!output ? 'Вывод пока пуст' : !lines.length ? 'Нет совпадений' : lines.map((line, index) => (
          <span key={index}
            className={failure.test(line) ? 'log-error' : warning.test(line) ? 'log-warning' : /\binfo\b/i.test(line) ? 'log-info' : ''}
            title={explain(line) || 'Двойной щелчок копирует строку'}
            onDoubleClick={async () => {
              try {
                await navigator.clipboard.writeText(line)
                notification.success({ key: 'terminal-success', duration: 3, title: 'Строка скопирована' })
              } catch {
                notification.error({ key: 'terminal-error', title: 'Браузер запретил копирование' })
              }
            }}
          >{line}{'\n'}</span>
        ))}
      </pre>
      <Typography.Text type="secondary">
        {job && !id && 'Начало команды ' + new Date(job.started * 1000).toLocaleString('ru') + '. '}
        Показан конец журнала с исходными метками времени (до 200 000 символов).
        Двойной щелчок копирует строку. Скачать весь журнал можно после завершения работы стенда.
      </Typography.Text>
    </Card>
  )
}
