import { createI18n } from '@lndrstrll/pomuku-i18n'
import { BusyProvider, MascotProvider } from '@lndrstrll/pomuku-ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { App } from './App'
import { strings } from './strings'
import './index.css'

const i18n = createI18n({ app: 'pomuku', resources: strings })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <MascotProvider images={{ still: '/pomuku.webp', footer: '/pomuku-footer.gif', large: '/pomuku.gif' }}>
        <BusyProvider>
          <App />
        </BusyProvider>
      </MascotProvider>
    </I18nextProvider>
  </StrictMode>,
)
