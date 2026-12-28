import { seriesLabel } from '../../shared/presentation'
import type { Plan } from '../../shared/api'
import { useEffect, useId, useMemo, useState } from 'react'
import { RotateCcw, Save } from 'lucide-react'
import { Alert, App, Button, Card, ConfigProvider, Flex, Input, Modal, Select, Tooltip, Typography } from 'antd'
import { type Preset, presetKey, presets, presetSource } from './presets'
import ConfigForm from './ConfigForm'
import PlanWarnings from './PlanWarnings'
import { type FileState, request, templatePath } from './configApi'
import { type Change, configDiff } from './configDiff'
import ConfigComparison from './ConfigComparison'

type Props = {
  onDirty: (value: boolean) => void
  snapshot?: string
  config: string
  onConfig: (path: string) => void
  busy: boolean
}

// Edit a draft while preserving YAML comments and immutable series settings.
export default function Config({ snapshot, onDirty, config, onConfig, busy }: Props) {
  const [file, setFile] = useState<FileState>()
  const [source, setSource] = useState('')
  const [section, setSection] = useState('experiment')
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  const { notification } = App.useApp()
  const noticeKey = useId()
  const [plan, setPlan] = useState<Plan | null>(null)
  const [pending, setPending] = useState(false)
  const [reset, setReset] = useState(0)
  const [raw, setRaw] = useState(false)
  const [changes, setChanges] = useState<Change[]>()

  const dirty = file && (!!snapshot || source !== file.source)
  const template = file?.template

  const presetKeys = useMemo(
    () => template ? presets.map(({ id }) => presetKey(template, id)) : [],
    [template],
  )

  const draftKey = useMemo(() => presetKey(source), [source])

  const activePreset = draftKey && presets[presetKeys.indexOf(draftKey)]?.id

  useEffect(() => onDirty(!!dirty), [dirty, onDirty])

  useEffect(() => {
    if (!dirty) return

    // Protect a draft on reload or tab close as well as in-app navigation.
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }

    window.addEventListener('beforeunload', guard)

    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty])

  const destination = 'configs/' + name + '.yaml'
  const locked = busy || pending

  // Load a file as an editable draft with the original retained for conflict detection.
  function load(data: FileState, path: string) {
    setReset((count) => count + 1)
    setFile(data)
    setName(path === templatePath ? 'custom' : path.slice(8, -5))
    setSource(data.source)
    setPlan(data.plan)
    setProblem(data.problem || '')
    setRaw(!data.plan)
    setChanges(undefined)
  }

  useEffect(() => {
    let active = true
    setFile(undefined)
    setProblem('')
    request(snapshot ? templatePath : config)
      .then(async (data) => {
        if (!active) return
        if (!snapshot) return load(data, config)
        const response = await fetch('/api/file?' + new URLSearchParams({ id: snapshot, name: 'benchmark.yaml' }))
        if (!response.ok) throw Error('Не удалось открыть снимок серии.')
        const text = await response.text()
        const preview = await request(templatePath, { preview: true, source: text })
        if (!active) return
        load({ ...data, source: text, plan: preview.plan }, templatePath)
        setName('copy-' + seriesLabel(snapshot).replace(/[.:]/g, '-'))
      })
      .catch((error) => {
        if (active) setProblem(error.message)
      })

    return () => {
      active = false
    }
  }, [config, snapshot])

  // Discard validation results whenever the text changes.
  function edit(text: string) {
    setSource(text)
    setPlan(null)
    setChanges(undefined)
    setProblem('')
  }

  // Replace the pending notice with the outcome of the same draft operation.
  async function runOperation(title: string, operation: () => Promise<{ title: string; plan: Plan | null }>) {
    setPending(true)
    setProblem('')
    notification.info({ key: noticeKey, title, closable: false })
    try {
      const result = await operation()
      const warnings = result.plan?.warnings
      if (warnings?.length) {
        notification.warning({ key: noticeKey, title: result.title, description: warnings.join(' ') })
      } else {
        notification.success({ key: noticeKey, title: result.title })
      }
    } catch (error) {
      const description = error instanceof Error ? error.message : String(error)
      setProblem(description)
      notification.error({ key: noticeKey, title: 'Проверьте параметры', description })
    } finally {
      setPending(false)
    }
  }

  // Validate a preset before replacing the current draft.
  function applyPreset(preset: Preset) {
    if (!file || (dirty && !confirm('Заменить текущий черновик настройками «' + preset.title + '»?'))) return
    return runOperation('Проверяем шаблон «' + preset.title + '»', async () => {
      const text = presetSource(file.template, preset.id)
      const preview = await request(templatePath, { preview: true, source: text })
      edit(text)
      setPlan(preview.plan)
      setReset((count) => count + 1)
      setRaw(false)
      return {
        title: 'Выбран шаблон «' + preset.title + '». ' + preset.detail + ' Файл на диске не изменён.',
        plan: preview.plan,
      }
    })
  }

  // Check the plan before showing the changes or committing a reviewed draft.
  function check(action: 'preview' | 'review' | 'save') {
    const preview = action !== 'save'
    return runOperation(preview ? 'Проверяем план' : 'Сохраняем ' + destination, async () => {
      const original = !snapshot && destination === config ? file?.source : undefined
      const result = await request(destination, { source, original, preview })
      setPlan(result.plan)
      if (action === 'save') {
        load(result, destination)
        onConfig(destination)
        return { title: 'Сохранено в ' + destination, plan: result.plan }
      }

      setRaw(false)
      if (action === 'review') {
        setChanges(configDiff(file?.plan ? file.source : undefined, source))
      }

      return { title: 'План проверен', plan: result.plan }
    })
  }

  if (!file)
    return problem ? (
      <Alert
        type="error"
        title={problem}
        action={
          (snapshot || config !== templatePath) && (
            <Tooltip title="Загрузить исходный файл benchmark.yaml.">
              <Button onClick={() => onConfig(templatePath)}>Открыть шаблон</Button>
            </Tooltip>
          )
        }
      />
    ) : (
      <Card loading />
    )

  return (
    <Flex vertical gap="large">
      {snapshot && <Alert type="info" title={'Копия снимка ' + seriesLabel(snapshot)} description="Сохраните под новым именем. Исходная серия останется без изменений." />}
      <Flex wrap align="center" gap="small" className="config-toolbar">
        <Select
          aria-label="Файл конфигурации"
          disabled={locked}
          style={{ width: 'var(--config-width, 280px)', maxWidth: '100%' }}
          value={snapshot ? 'Снимок ' + seriesLabel(snapshot) : config}
          options={file.files.map((value) => ({ value }))}
          onChange={(path) => {
            if (!dirty || confirm('Отменить изменения и открыть другой файл?')) {
              onConfig(path)
            }
          }}
        />
        <Tooltip
          title={raw ? 'Проверить YAML и открыть поля формы.' : 'Открыть текст настроек для ручной правки.'}
        >
          <Button disabled={locked} onClick={() => (raw ? check('preview') : setRaw(true))}>
            {raw ? 'К форме' : 'YAML'}
          </Button>
        </Tooltip>
        <Tooltip title="Вернуть последнюю сохранённую версию выбранного файла.">
          <Button
            aria-label="Отменить правки"
            className="config-reset"
            disabled={!dirty || pending}
            onClick={() => {
              load(file, snapshot ? templatePath : config)
            }}
            icon={<RotateCcw size={15} />}
          >
            <span>Отменить правки</span>
          </Button>
        </Tooltip>
        <Flex wrap gap="small" justify="end" style={{ marginInlineStart: 'auto' }}>
          {presets.map((preset) => (
            <Tooltip key={preset.id} title={preset.detail}>
              <Button
                type={activePreset === preset.id ? 'primary' : 'default'}
                aria-pressed={activePreset === preset.id}
                disabled={locked}
                onClick={() => applyPreset(preset)}
              >
                {preset.title}
              </Button>
            </Tooltip>
          ))}
        </Flex>
      </Flex>
      <Card size="small">
        <Flex wrap gap="middle" align="center">
          {plan ? (
            <>
              <Typography.Text strong>Запусков {plan.runs}</Typography.Text>
              <span>Сессий {plan.sessions}</span>
              <span>{Number(plan.frequency_hz.toFixed(2))} Гц</span>
              <span>Прогрев {plan.warmup_seconds} с</span>
              <span>Измерение {plan.measurement_seconds} с</span>
              <span>Бюджет {Math.round((plan.series_budget_seconds / 60) * 10) / 10} мин</span>
            </>
          ) : (
            <Typography.Text type="secondary">Проверьте изменения для расчёта плана</Typography.Text>
          )}
          <Tooltip title="Проверить настройки и рассчитать число запусков и длительность фаз без запуска стенда.">
            <Button style={{ marginLeft: 'auto' }} disabled={locked} onClick={() => check('preview')}>
              Проверить план
            </Button>
          </Tooltip>
        </Flex>
      </Card>
      {plan && !changes && <PlanWarnings plan={plan} original={file.plan} />}
      {problem && !changes && (
        <Alert showIcon type="error" title="Проверьте параметры" description={problem} />
      )}
      <ConfigProvider componentDisabled={locked}>
        <Card>
          {raw ? (
            <Input.TextArea
              aria-label="Редактор YAML"
              spellCheck={false}
              value={source}
              rows={22}
              style={{ fontFamily: 'monospace' }}
              onChange={(event) => edit(event.target.value)}
            />
          ) : (
            <ConfigForm
              source={source}
              edit={edit}
              section={section}
              setSection={setSection}
              problem={problem}
              locked={locked}
              reset={reset}
            />
          )}
        </Card>
        <Card size="small">
          <Flex gap="small" vertical>
            <Flex wrap gap="small">
              <Input
                prefix="configs/"
                suffix=".yaml"
                aria-label="Имя файла"
                value={name}
                style={{ width: 'var(--config-width, 280px)', maxWidth: '100%' }}
                onChange={(event) => {
                  setName(event.target.value)
                  setChanges(undefined)
                }}
              />
              <Tooltip
                title={
                  !snapshot && destination === config
                    ? 'Проверить изменения перед обновлением файла.'
                    : 'Проверить настройки перед сохранением в новый файл.'
                }
              >
                <Button
                  icon={<Save size={16} />}
                  type="primary"
                  disabled={locked || !name || destination === templatePath}
                  onClick={() => check('review')}
                >
                  {!snapshot && destination === config ? 'Сохранить' : 'Сохранить копию'}
                </Button>
              </Tooltip>
            </Flex>
            <Typography.Text type="secondary">
              Шаблон benchmark.yaml доступен для чтения. Для новой копии укажите свободное имя латиницей.
            </Typography.Text>
          </Flex>
        </Card>
      </ConfigProvider>
      <Modal
        title={'Сохранить ' + destination + '?'}
        centered
        width={840}
        styles={{
          container: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100dvh - 32px)' },
          header: { paddingInlineEnd: 32, overflowWrap: 'anywhere', marginBottom: 16 },
          body: { overflowY: 'auto', overflowWrap: 'anywhere' },
          footer: { marginTop: 16 },
        }}
        footer={(buttons) => (
          <>
            {problem && (
              <Alert
                showIcon
                type="error"
                title={problem}
                style={{ textAlign: 'start', marginBottom: 16, maxHeight: '25dvh', overflow: 'auto', overflowWrap: 'anywhere' }}
              />
            )}
            {buttons}
          </>
        )}
        open={!!changes}
        okText={<Tooltip title="Записать проверенные настройки в выбранный файл.">Сохранить</Tooltip>}
        cancelText="Отмена"
        confirmLoading={pending}
        okButtonProps={{ disabled: locked }}
        onOk={() => check('save')}
        onCancel={() => !pending && setChanges(undefined)}
      >
        <Flex vertical gap="middle">
          {plan && <PlanWarnings plan={plan} original={file.plan} />}
          {changes && <ConfigComparison changes={changes} />}
        </Flex>
      </Modal>
    </Flex>
  )
}
