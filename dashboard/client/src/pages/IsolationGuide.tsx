import { Flex, Typography } from 'antd'

// Keep recovery commands available even after the dashboard server exits.
export default function IsolationGuide({ id }: { id: string }) {
  const log = 'tail -n 30 results/main/' + id + '/overnight.log'
  return (
    <Flex vertical gap="small">
      <span>После запуска контроллера панель отключится автоматически. Закройте вкладку. Чтобы проверить ход серии, выполните из корня проекта</span>
      <Typography.Text code copyable={{ text: log }}>{log}</Typography.Text>
      <span>Для возврата запустите панель и откройте <Typography.Text copyable>{window.location.origin}</Typography.Text> в браузере. Во время сбора это создаёт нагрузку.</span>
      <Typography.Text code copyable>./dashboard/start.sh</Typography.Text>
    </Flex>
  )
}
