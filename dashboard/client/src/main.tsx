import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App, ConfigProvider, theme } from 'antd'
import ru from 'antd/locale/ru_RU'
import './main.css'
import Dashboard from './app/Dashboard'

// Apply the Russian locale and the selected Ant Design theme to every section.
function Root() {
  const [dark, setDark] = useState(localStorage.getItem('theme') === 'dark')

  return (
    <ConfigProvider
      locale={ru}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: dark ? '#82aaff' : '#285bea',
          borderRadius: 9,
          motion: false,
          controlHeight: 37,
          colorBgLayout: dark ? '#101622' : '#f4f6fb',
          colorText: dark ? '#eff4ff' : '#17243c',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif',
        },
        components: {
          Layout: {
            headerBg: dark ? '#151d2b' : 'white',
            siderBg: dark ? '#151d2b' : 'white',
            headerPadding: '0 4%',
          },
          Menu: { itemHeight: 46, itemMarginBlock: 6, itemMarginInline: 14, itemBg: 'transparent' },
        },
      }}
    >
      <App notification={{ placement: 'bottomRight', duration: 0 }} className={dark ? 'dark' : 'light'}>
        <Dashboard
          dark={dark}
          toggle={() => {
            localStorage.setItem('theme', dark ? 'light' : 'dark')
            setDark(!dark)
          }}
        />
      </App>
    </ConfigProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Root />)
