import { Flex, Tag, theme, Typography } from 'antd'
import type { Change } from './configDiff'
import { fields, sections } from './fields'
import './ConfigComparison.css'

// Identify each profile and reuse the editor's labels for ordinary fields.
function fieldLabel(path: string) {
  const [, group, id, key] = path.split('.')

  if (group === 'profiles') {
    if (!id) return 'Порядок профилей'
    if (key === 'delay_ms') return `Профиль ${id} · задержка, мс`
    if (key === 'loss_pct') return `Профиль ${id} · потери, %`
    return `Профиль ${id}`
  }

  const field = path.split('.').at(-1)!
  return fields[field]?.[0] ?? field
}

// Group changes by editor section and keep both values visible on narrow screens.
export default function ConfigComparison({ changes }: { changes: Change[] }) {
  const { token } = theme.useToken()

  if (!changes.length) return <Typography.Text type="secondary">Значения параметров совпадают с исходными.</Typography.Text>

  const groups = new Map<string, Change[]>()
  for (const change of changes) {
    const section = change.path.split('.')[0]
    if (!groups.has(section)) groups.set(section, [])
    groups.get(section)!.push(change)
  }

  return (
    <Flex vertical gap="middle" className="config-comparison">
      {[...groups].map(([section, rows]) => (
        <section key={section} style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadiusLG }}>
          <div className="comparison-row comparison-heading" style={{ background: token.colorFillQuaternary }}>
            <strong>{sections[section]?.[0] ?? section}</strong>
            <span aria-hidden="true">Было</span>
            <span aria-hidden="true">Станет</span>
          </div>
          {rows.map(({ path, before, after }) => (
            <div className="comparison-row" key={path} style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}>
              <div>
                <div>{fieldLabel(path)}</div>
                <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>{path}</Typography.Text>
              </div>
              <div>
                <small>Было</small>
                {before ?? '—'}
              </div>
              <div style={{ color: token.colorPrimaryText, fontWeight: token.fontWeightStrong }}>
                <small>Станет</small>
                {before === undefined && <Tag color="success">Добавлено</Tag>}
                {after ?? <Tag color="error">Удалено</Tag>}
              </div>
            </div>
          ))}
        </section>
      ))}
    </Flex>
  )
}
