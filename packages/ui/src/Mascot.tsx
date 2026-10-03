import { createContext, use, type ReactNode } from 'react'
import { cn } from './lib/utils.js'

/**
 * An app's mascot, in the sizes it's drawn at. `still` is the only one an app
 * has to have; the animated ones fall back to it.
 */
export interface MascotImages {
  /** A small still image, for places that shouldn't move, like the sign-in wall. */
  still: string
  /** A small animation for the footer of every page. */
  footer?: string
  /** The large animation, for the loading state and the footer's hover. */
  large?: string
}

const MascotContext = createContext<MascotImages | null>(null)

/** Gives every loading state, wall and footer below it the app's mascot. */
export function MascotProvider({ images, children }: { images: MascotImages; children: ReactNode }) {
  return <MascotContext value={images}>{children}</MascotContext>
}

/**
 * The app's mascot; nothing at all in an app that has none. Sizing comes from
 * `className` (a width); the image is square. The footer's animation gives way
 * to the still for a visitor who asks for less motion.
 */
export function Mascot({ className, large = false, footer = false }: { className?: string; large?: boolean; footer?: boolean }) {
  const images = use(MascotContext)
  if (!images) return null
  const img = (
    <img
      src={(large ? images.large : footer ? images.footer : undefined) ?? images.still}
      alt=""
      aria-hidden
      draggable={false}
      className={cn('inline-block aspect-square select-none', className)}
    />
  )
  if (!footer || !images.footer) return img
  return (
    <picture>
      <source srcSet={images.still} media="(prefers-reduced-motion: reduce)" />
      {img}
    </picture>
  )
}
