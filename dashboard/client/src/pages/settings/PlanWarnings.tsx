import { Alert, Typography } from 'antd'
import { estimate } from '../../shared/duration'
import type { Plan } from '../../shared/api'

// Show consequences of a valid plan without blocking deliberate stress tests.
export default function PlanWarnings({ plan, original }: { plan: Plan; original?: Plan | null }) {
  const seconds = plan.estimated_run_seconds * plan.runs

  return (
    <>
      {Number.isFinite(seconds) && seconds > 0 && (
        <Typography.Text type="secondary">
          По плану ≈ {estimate(seconds)} на всю серию с прогревом, ожиданием ответов и паузами.
          Запуск контейнеров, проверки и анализ займут дополнительное время.
        </Typography.Text>
      )}
      {plan.warnings.map((warning) => (
        <Alert key={warning} type="warning" showIcon title={warning} />
      ))}
      {original && plan.runs !== original.runs && (
        <Alert type="info" showIcon title={`Количество прогонов изменится с ${original.runs} до ${plan.runs}.`} />
      )}
    </>
  )
}
