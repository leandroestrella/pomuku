import { useTranslation } from 'react-i18next'
import { GlyphButton } from './GlyphButton.js'

/**
 * Shown when a read can't reach the backend. Not the same as an empty or
 * not-found state: the data may well be there, so it offers another try
 * instead of implying there's nothing.
 */
export function RetryNotice({ onRetry, message }: { onRetry: () => void; message?: string }) {
  const { t } = useTranslation()
  return (
    <div className="py-12 text-center">
      <p className="text-muted-foreground text-sm">{message ?? t('common.loadFailed')}</p>
      <div className="mt-3">
        <GlyphButton variant="outline" size="sm" onClick={onRetry} glyph="🔄" label={t('common.retry')} />
      </div>
    </div>
  )
}
