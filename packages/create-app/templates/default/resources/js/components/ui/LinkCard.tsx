// guren-ui: LinkCard v1. `guren upgrade` replaces this file only while it is unedited.
import { Link } from '@inertiajs/react'
import type { HTMLAttributes, ReactNode } from 'react'

const CARD =
  'relative flex flex-col rounded-g-card border border-g-line-strong bg-g-panel p-4 transition has-[>a:hover]:border-g-muted has-[>a:active]:bg-g-raised'
// `after:` stretches the link over the card and draws the focus ring around all of it.
const LINK =
  'peer font-bold text-g-heading underline-offset-4 outline-hidden after:absolute after:inset-0 after:rounded-g-card hover:underline focus-visible:after:outline-solid focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-g-focus'
const FOOT = 'mt-3 flex items-center justify-between gap-3 text-g-muted transition peer-hover:text-g-heading peer-hover:[&>svg]:translate-x-1'

export interface LinkCardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  href: string
  /** The card's one link, and all a screen reader hears of it: keep it to the name of the thing. */
  title: ReactNode
  /** A line above the title, such as a status or a date. */
  meta?: ReactNode
  /** Controls of their own, such as an Edit link. They sit beside the card's link, never inside it. */
  actions?: ReactNode
}

/** A card that opens something: the whole card is pressable, and it holds one link rather than being one. */
export function LinkCard({ href, title, meta, actions, className, children, ...props }: LinkCardProps) {
  return (
    <article className={[CARD, className].filter(Boolean).join(' ')} {...props}>
      {meta ? <div className="mb-2 flex items-center justify-between gap-3 text-xs text-g-muted">{meta}</div> : null}
      <Link href={href} className={LINK}>{title}</Link>
      {children ? <div className="mt-1 text-sm text-g-text-2">{children}</div> : null}
      <div className={FOOT}>
        <div className="relative z-10 flex items-center gap-2">{actions}</div>
        <svg viewBox="0 0 18 18" aria-hidden="true" className="size-4.5 shrink-0 fill-none stroke-current stroke-2 transition motion-reduce:transition-none">
          <path d="M3.5 9h11M10 4.5 14.5 9 10 13.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </article>
  )
}
