import { Flex, Typography } from 'antd'

// Keep recovery commands available even after the dashboard server exits.
export default function IsolationGuide({ id }: { id: string }) {
  const log = 'tail -n 30 results/main/' + id + '/overnight.log'

  return (
    <Flex vertical gap="small">
      <span>Когда панель отключится, закройте вкладку. Чтобы увидеть последние 30 строк журнала, выполните команду из корня проекта.</span>
      <Typography.Text code copyable={{ text: log }}>{log}</Typography.Text>
      <span>Чтобы вернуться в панель, запустите её из корня проекта.</span>
      <Typography.Text code copyable>./scripts/start-dashboard.sh</Typography.Text>
      <span>Затем откройте <Typography.Text copyable>{window.location.origin}</Typography.Text> в браузере. Открытая панель создаёт нагрузку на стенд.</span>
    </Flex>
  )
}
