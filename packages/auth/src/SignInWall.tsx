import { GlyphButton, LoadingAvatar, Mascot } from '@lndrstrll/pomuku-ui'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from './AuthProvider.js'
import type { Role } from './session.js'

/**
 * What a private page shows in place of itself. A page puts this up instead of
 * sending the visitor elsewhere, so a shared link always opens and says where
 * it landed. Three states: still checking, signed out, and signed in with an
 * account that isn't on the app's list. Signing in only happens from the
 * header, so there's one sign-in button in the app, always in the same place.
 */
export function SignInWall() {
  const { t } = useTranslation()
  const { status, configured, signOut } = useAuth()

  if (status === 'loading') return <LoadingAvatar />
  const notAllowed = status === 'signed-in'

  return (
    <div className="mx-auto max-w-sm py-16 text-center">
      <Mascot className="mx-auto w-24" />
      <h2 className="mt-4 text-base font-medium">{t('auth.wallTitle')}</h2>
      <p className="text-muted-foreground mt-2 text-sm">{notAllowed ? t('auth.wallNotAllowed') : t('auth.wallBody')}</p>
      {configured && notAllowed && (
        <div className="mt-4">
          <GlyphButton variant="outline" size="sm" onClick={signOut} glyph="🚪" label={t('auth.signOut')} />
        </div>
      )}
    </div>
  )
}

/** Shows its children to people on the app's list (to admins only, with `role="admin"`), and the wall to everyone else. */
export function Private({ role, children }: { role?: Role; children: ReactNode }) {
  const auth = useAuth()
  const allowed = auth.authorized && (role !== 'admin' || auth.role === 'admin')
  return allowed ? children : <SignInWall />
}
