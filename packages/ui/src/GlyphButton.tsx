import type { ComponentProps } from 'react'
import { Button } from './components/button.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './components/tooltip.js'
import { cn } from './lib/utils.js'

/**
 * A button that shows an emoji in place of its word: ✏️ edit, 💾 save,
 * ❌ cancel. The word stays as the accessible name and shows in a tooltip.
 * It keeps at least the width the word had, so the tap target doesn't shrink
 * on a phone.
 *
 * The tooltip hangs off a wrapper rather than the button, so it still shows
 * on a disabled button, which takes no pointer events of its own. With
 * `asChild`, pass the element (a link) with the glyph inside it; otherwise
 * the glyph is the content.
 */
export function GlyphButton({ glyph, label, className, children, ...props }: ComponentProps<typeof Button> & { glyph?: string; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Button {...props} aria-label={label} className={cn('min-w-12 flex-1 text-base', className)}>
            {children ?? glyph}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
