import { AuthProvider } from '@lndrstrll/pomuku-auth'
import { BusyProvider, LoadingOverlay, MascotProvider } from '@lndrstrll/pomuku-ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { App } from './App'
import { auth, client, googleClientId, i18n } from './wiring'
import './index.css'

// someone opened the app: the backend takes a look at the sheet, if its last look is old enough
client.visit()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <MascotProvider images={{ still: '/mascot.svg' }}>
        <BusyProvider>
          <AuthProvider auth={auth} googleClientId={googleClientId}>
            <App />
            <LoadingOverlay />
          </AuthProvider>
        </BusyProvider>
      </MascotProvider>
    </I18nextProvider>
  </StrictMode>,
)
