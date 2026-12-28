import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Card, Image, Select, Tooltip, Typography } from 'antd'

// Build a same-origin URL to an allowlisted result file.
export function fileUrl(id: string, name: string) {
  return '/api/file?' + new URLSearchParams({ id, name })
}

// Preview original figures and text without executing embedded markup.
export function Files({ id, files }: { id: string; files: string[] }) {
  const preview = files.filter((name) => /\.(md|png|yaml)$/.test(name))

  const [name, setName] = useState(preview.find((item) => item.endsWith('rtt-ecdf.png')) ?? preview[0])
  const [text, setText] = useState('')

  useEffect(() => {
    if (!name || name.endsWith('.png')) return

    const controller = new AbortController()
    setText('')
    fetch(fileUrl(id, name), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.text()
      })
      .then(setText)
      .catch(() => {
        if (!controller.signal.aborted) setText('Ошибка чтения файла')
      })

    return () => controller.abort()
  }, [id, name])

  return (
    <>
      {name && (
        <Card>
          <Select
            aria-label="Предпросмотр файла"
            value={name}
            onChange={setName}
            style={{ width: '100%' }}
            options={preview.map((value) => ({ value }))}
          />
          {name.endsWith('.png') ? <Image width="100%" src={fileUrl(id, name)} alt={name} /> : <pre>{text}</pre>}
        </Card>
      )}
      <Card title="Скачать файлы">
        <div className="result-files">
          {files.map((item) => (
            <Tooltip key={item} title={'Скачать файл серии · ' + item}>
              <Typography.Link download={item.split('/').pop()} href={fileUrl(id, item)}>
                <Download size={15} /> {item}
              </Typography.Link>
            </Tooltip>
          ))}
        </div>
      </Card>
    </>
  )
}
