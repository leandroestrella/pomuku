import { useTranslation } from 'react-i18next'
import { useBusy } from './BusyProvider.js'
import { useCountAsLoadingAvatar } from './hooks/useLoadingAvatarShown.js'
import { Mascot } from './Mascot.js'

/** Three dots that blink in turn, to say something is under way. */
export function LoadingDots() {
  return (
    <span className="ml-0.5 inline-flex" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} style={{ animation: 'pomuku-blink 1.4s infinite', animationDelay: `${i * 0.2}s` }}>
          .
        </span>
      ))}
    </span>
  )
}

/**
 * The shared "loading" picture: the mascot with a speech bubble above it (a
 * bordered box and a tail made of two triangles, which, unlike a rotated
 * square, leaves a clean rim at the tip). Used wherever a page waits on data
 * or a save. While one is on screen the footer mascot's hover stays shut, so
 * there's never a second large mascot on top of it.
 */
export function LoadingAvatar() {
  const { t } = useTranslation()
  useCountAsLoadingAvatar()

  return (
    <div className="flex flex-col items-center gap-6 py-8 text-center">
      <div className="relative inline-block rounded-2xl border-2 border-black bg-white px-4 py-2 text-sm font-bold text-black shadow-md">
        {t('common.loading')}
        <LoadingDots />
        <div className="absolute top-full left-1/2 -mt-px -translate-x-1/2">
          <div className="h-0 w-0 border-x-[11px] border-t-[13px] border-x-transparent border-t-black" />
          <div className="absolute top-0 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[9px] border-t-[11px] border-x-transparent border-t-white" />
        </div>
      </div>
      <Mascot large className="w-64 max-w-[80vw] sm:w-80" />
    </div>
  )
}

/**
 * One veil over the whole app while a save is under way. It sits above
 * dialogs, so a save started from inside one shows the same thing.
 */
export function LoadingOverlay() {
  const { busy } = useBusy()
  if (!busy) return null
  return (
    <div className="bg-background/70 fixed inset-0 z-[100] flex items-center justify-center backdrop-blur-xs" role="status" aria-live="polite">
      <LoadingAvatar />
    </div>
  )
}
