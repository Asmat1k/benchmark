import { Alert } from 'antd'
import { estimate } from '../../shared/duration'
import type { Plan } from '../../shared/api'

// Show consequences of a valid plan without blocking deliberate stress tests.
export default function PlanWarnings({ plan, original }: { plan: Plan; original?: Plan | null }) {
  return (
    <>
      <span className="caption">
        По плану ≈ {estimate(plan.estimated_run_seconds * plan.runs)} на всю серию с прогревом, ожиданием ответов и паузами.
        Запуск контейнеров, проверки и анализ займут дополнительное время.
      </span>
      {plan.warnings.map((warning) => (
        <Alert key={warning} type="warning" showIcon title={warning} />
      ))}
      {original && plan.runs !== original.runs && (
        <Alert type="info" showIcon title={`Количество прогонов изменится с ${original.runs} до ${plan.runs}.`} />
      )}
    </>
  )
}
