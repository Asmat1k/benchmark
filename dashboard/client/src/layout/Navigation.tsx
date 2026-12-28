import { seriesLabel } from '../shared/presentation'
import { useState } from 'react'
import { Button, Flex, Layout, Grid, Menu, Tag, Tooltip } from 'antd'
import {
  Activity,
  History,
  Columns2,
  ChartNoAxesCombined,
  ClipboardCheck,
  FlaskConical,
  LayoutDashboard,
  Moon,
  Settings2,
  SquareTerminal,
  Sun,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import type { Status } from '../shared/api'
import type { Page } from '../shared/pages'

const sections = {
  overview: { label: 'Обзор', icon: LayoutDashboard },
  history: { label: 'История', icon: History },
  compare: { label: 'Сравнение серий', icon: Columns2 },
  settings: { label: 'Конфигурации', icon: Settings2 },
  checks: { label: 'Диагностика', icon: ClipboardCheck },
  experiment: { label: 'Запуск серии', icon: FlaskConical },
  monitoring: { label: 'Мониторинг', icon: Activity },
  results: { label: 'Результаты', icon: ChartNoAxesCombined },
  terminal: { label: 'Журналы', icon: SquareTerminal },
} satisfies Record<Page, { label: string; icon: typeof Activity }>

// Keep collapsed icons in the same order as the expanded groups.
function item(key: Page) {
  const { label, icon: Icon } = sections[key]
  return { key, label, icon: <Icon size={18} /> }
}

// Render responsive navigation and the dashboard controls.
export default function Navigation({
  page,
  show,
  waiting,
  sending,
  exitDashboard,
  dark,
  toggle,
  error,
  status,
  updated,
  docker,
  busy,
  children,
}: {
  page: Page
  show: (page: Page) => void
  waiting: boolean
  sending: boolean
  exitDashboard: () => void
  dark: boolean
  toggle: () => void
  error: string
  status?: Status
  updated?: number
  docker?: string
  busy: boolean
  children: React.ReactNode
}) {
  const desktop = Grid.useBreakpoint().lg

  const [compact, setCompact] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  const collapsed = desktop ? compact : !mobileOpen
  const menuAction = collapsed ? 'Развернуть меню' : 'Свернуть меню'
  const menu = [
    item('overview'),
    { type: 'group' as const, label: 'Эксперименты', children: [item('experiment'), ...(status?.running ? [item('monitoring')] : []), item('history')] },
    { type: 'group' as const, label: 'Исследование', children: [item('results'), item('compare')] },
    { type: 'group' as const, label: 'Стенд', children: [item('settings'), item('checks'), item('terminal')] },
  ]

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider
        theme={dark ? 'dark' : 'light'}
        width={248}
        trigger={null}
        collapsedWidth={desktop ? 80 : 0}
        collapsed={collapsed}
      >
        <div className="brand">
          <Activity size={29} />
          {!collapsed && 'Benchmark'}
        </div>
        <Menu
          id="dashboard-menu"
          mode="inline"
          selectedKeys={[page]}
          items={collapsed ? menu.flatMap((entry) => 'children' in entry ? entry.children : [entry]) : menu}
          onClick={({ key }) => {
            setMobileOpen(false)
            show(key as Page)
          }}
        />
        <div className="menu-toggle">
          <Tooltip title={menuAction} placement="right">
            <Button
              block
              type={desktop || mobileOpen ? 'text' : 'default'}
              aria-label={menuAction}
              aria-expanded={!collapsed}
              aria-controls="dashboard-menu"
              icon={collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
              onClick={() => (desktop ? setCompact(!compact) : setMobileOpen(!mobileOpen))}
            >
              {!collapsed && menuAction}
            </Button>
          </Tooltip>
        </div>
      </Layout.Sider>
      <Layout>
        <Layout.Header>
          <Flex justify="space-between" align="center" gap="small">
            <Flex gap="small" align="center" style={{ minWidth: 0 }}>
              <span className="location">{seriesLabel(status?.running || status?.prepared?.id || 'Локальный стенд')}</span>
              {desktop && docker && <Tooltip title="По последней проверке окружения"><Tag>Docker · {docker}</Tag></Tooltip>}
              {desktop && updated && <span className="last-update">Обновлено в {new Date(updated).toLocaleTimeString('ru')}</span>}
            </Flex>
            <Flex align="center" gap="small">
              <Tag color={error ? 'red' : busy ? 'gold' : 'green'}>
                {error ? 'Нет связи' : !status ? 'Подключение' : busy ? 'Стенд занят' : 'Нет активных задач'}
              </Tag>
              <Tooltip
                title={
                  waiting
                    ? 'Дождитесь окончания проверки или подготовки.'
                    : 'Остановить сервер панели. Серия продолжит работу.'
                }
              >
                <Button
                  aria-label="Выйти"
                  type="text"
                  disabled={sending || waiting}
                  icon={<LogOut size={18} />}
                  onClick={exitDashboard}
                >
                  {desktop ? 'Выйти' : null}
                </Button>
              </Tooltip>
              <Tooltip title="Переключить светлую и тёмную темы.">
                <Button
                  type="text"
                  aria-label="Сменить тему"
                  icon={dark ? <Sun size={20} /> : <Moon size={20} />}
                  onClick={toggle}
                />
              </Tooltip>
            </Flex>
          </Flex>
        </Layout.Header>
        <Layout.Content>
          <Flex vertical gap="large">
            <Flex align="center" justify="space-between" wrap gap="small">
              <h1>{sections[page].label}</h1>
            </Flex>
            {children}
          </Flex>
        </Layout.Content>
      </Layout>
    </Layout>
  )
}
