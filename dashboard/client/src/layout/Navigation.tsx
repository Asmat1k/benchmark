import { useState } from 'react'
import { App, Button, Flex, Layout, Grid, Menu, Tag, Tooltip } from 'antd'
import {
  Activity,
  ChartNoAxesCombined,
  CircleHelp,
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
  settings: { label: 'Настройки', icon: Settings2 },
  checks: { label: 'Проверки', icon: ClipboardCheck },
  experiment: { label: 'Эксперимент', icon: FlaskConical },
  monitoring: { label: 'Мониторинг', icon: Activity },
  results: { label: 'Результаты', icon: ChartNoAxesCombined },
  terminal: { label: 'Журналы', icon: SquareTerminal },
} satisfies Record<Page, { label: string; icon: typeof Activity }>

const menu = Object.entries(sections).map(([key, { label, icon: Icon }]) => ({
  key,
  label,
  icon: <Icon size={18} />,
}))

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
  busy: boolean
  children: React.ReactNode
}) {
  const { modal } = App.useApp()
  const desktop = Grid.useBreakpoint().lg
  const [compact, setCompact] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const collapsed = desktop ? compact : !mobileOpen
  const menuAction = collapsed ? 'Развернуть меню' : 'Свернуть меню'
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider
        theme={dark ? 'dark' : 'light'}
        width={228}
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
          items={menu}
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
          <Flex justify="space-between" align="center">
            <Flex gap={10} align="center">
              <span className="location">Локальный стенд</span>
            </Flex>
            <Flex align="center" gap={12}>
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
              <Tooltip title="Как начать">
                <Button
                  aria-label="Справка"
                  type="text"
                  icon={<CircleHelp size={20} />}
                  onClick={() =>
                    modal.info({
                      title: 'Первый эксперимент',
                      content: (
                        <>
                          <p>
                            Для короткой серии выберите один профиль, один блок и одну сессию. Выберите бюджет
                            и сохраните копию.
                          </p>
                          <p>
                            Запустите Docker на Linux ARM64 без эмуляции. Отключите автоматический переход
                            в спящий режим. Для допуска нужны 2 CPU, 4 109 484 032 байта памяти Docker и 10 ГиБ
                            свободного места на хосте и в Docker.
                          </p>
                          <p>
                            Подготовьте серию в разделе «Эксперимент». Запустите её в течение суток. Паузы
                            входят в бюджет.
                          </p>
                        </>
                      ),
                    })
                  }
                />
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
          <Flex vertical gap={20}>
            <Flex align="center" justify="space-between" wrap gap={12}>
              <h1>{sections[page].label}</h1>
              {page === 'overview' && (
                <Tooltip title="Проверить план и подготовить серию перед запуском.">
                  <Button
                    type="primary"
                    size="large"
                    icon={<FlaskConical size={18} />}
                    onClick={() => show('experiment')}
                  >
                    Новый эксперимент
                  </Button>
                </Tooltip>
              )}
            </Flex>
            {children}
          </Flex>
        </Layout.Content>
      </Layout>
    </Layout>
  )
}
