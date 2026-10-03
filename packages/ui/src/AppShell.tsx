import { Slot } from 'radix-ui'
import { createContext, use, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBusy } from './BusyProvider.js'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './components/tooltip.js'
import { useHideOnScroll } from './hooks/useHideOnScroll.js'
import { useLoadingAvatarShown } from './hooks/useLoadingAvatarShown.js'
import { cn } from './lib/utils.js'
import { Mascot } from './Mascot.js'

const SubHeaderContext = createContext<HTMLElement | null>(null)
const ActionSlotContext = createContext<HTMLElement | null>(null)

/**
 * Puts a page's own toolbar (a filter bar, say) inside the sticky header, so
 * that it stays in view with the brand row as one header.
 */
export function SubHeader({ children }: { children: ReactNode }) {
  const slot = use(SubHeaderContext)
  return slot ? createPortal(children, slot) : null
}

/**
 * Puts a page's main action (an "add" button, say) on the header's second
 * row, beside the sign-in control: the same place on every page.
 */
export function HeaderAction({ children }: { children: ReactNode }) {
  const slot = use(ActionSlotContext)
  return slot ? createPortal(children, slot) : null
}

/**
 * A glyph in the header's navigation: an emoji link with its name in a
 * tooltip. The child is the link itself, of whatever router the app uses:
 * `<NavGlyph label="history"><Link to="/history">🕘</Link></NavGlyph>`.
 */
export function NavGlyph({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Slot.Root aria-label={label} className="hover:bg-accent rounded-md p-1 text-lg leading-none sm:p-2">
          {children}
        </Slot.Root>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * The mascot in the footer, linking wherever the child link goes (the about
 * page, usually). Hovering shows it large in the middle of the screen, unless
 * something more important is there: a save under way, a loading state, or
 * whatever else the app says with `quiet`.
 */
export function FooterMascot({ label, quiet = false, children }: { label: string; quiet?: boolean; children: ReactNode }) {
  const { busy } = useBusy()
  const loadingShown = useLoadingAvatarShown()
  const [hovered, setHovered] = useState(false)
  return (
    <div className="relative">
      <Slot.Root aria-label={label} title={label} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        {children}
      </Slot.Root>
      {hovered &&
        !quiet &&
        !busy &&
        !loadingShown &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
            <Mascot large className="w-64 max-w-[80vw] sm:w-80" />
          </div>,
          document.body,
        )}
    </div>
  )
}

export interface AppShellProps {
  /** The app's wordmark, linking home. */
  brand: ReactNode
  /** The header's glyphs: the language switcher and `NavGlyph`s. */
  nav?: ReactNode
  /** The sign-in control, on the header's second row. */
  account?: ReactNode
  /** The footer's three places: left, the mascot in the middle, right. */
  footer?: { left?: ReactNode; center?: ReactNode; right?: ReactNode }
  children: ReactNode
}

/**
 * The page every app is laid out on: a sticky header (brand and navigation,
 * then a row with the page's main action and the sign-in control, then the
 * page's own toolbar) over the page, and a sticky footer. Header and footer
 * slide out of the way while scrolling down and come back on the way up: on a
 * phone they are a large share of the screen.
 */
export function AppShell({ brand, nav, account, footer, children }: AppShellProps) {
  const [subHeader, setSubHeader] = useState<HTMLDivElement | null>(null)
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null)
  const hidden = useHideOnScroll()

  return (
    <TooltipProvider>
      <div className="flex min-h-svh flex-col">
        <header className={cn('bg-background/90 sticky top-0 z-30 border-b backdrop-blur transition-transform duration-200', hidden && '-translate-y-full')}>
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">{brand}</div>
            <div className="flex shrink-0 items-center sm:gap-1">{nav}</div>
          </div>
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pb-3 sm:px-6">
            <div ref={setActionSlot} className="flex items-center gap-2" />
            {account}
          </div>
          <div ref={setSubHeader} className="mx-auto w-full max-w-6xl px-4 empty:hidden sm:px-6" />
        </header>

        <ActionSlotContext value={actionSlot}>
          <SubHeaderContext value={subHeader}>
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>
          </SubHeaderContext>
        </ActionSlotContext>

        {footer && (
          <footer className={cn('bg-background/90 sticky bottom-0 z-30 border-t backdrop-blur transition-transform duration-200', hidden && 'translate-y-full')}>
            {/* a grid, not a row pushed apart, so that the middle is the true middle whatever the widths of the sides */}
            <div className="mx-auto grid w-full max-w-6xl grid-cols-3 items-center px-4 py-4 sm:px-6">
              <div className="flex items-center gap-3 justify-self-start">{footer.left}</div>
              <div className="justify-self-center">{footer.center}</div>
              <div className="flex items-center gap-3 justify-self-end">{footer.right}</div>
            </div>
          </footer>
        )}
      </div>
    </TooltipProvider>
  )
}
