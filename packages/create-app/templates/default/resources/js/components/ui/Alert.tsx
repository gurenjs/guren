// guren-ui: Alert v2. `guren upgrade` replaces this file only while it is unedited.
import type { HTMLAttributes, ReactNode } from 'react'

export type AlertTone = 'ok' | 'warn' | 'danger'

// A shape per tone (disc, triangle, octagon), so the tone reads without its color.
const TONES: Record<AlertTone, { ground: string; icon: string; shape: string; glyph: string }> = {
  ok: {
    ground: 'bg-g-ok-tint',
    icon: 'text-g-ok',
    shape: 'M9 .8a8.2 8.2 0 1 1 0 16.4A8.2 8.2 0 0 1 9 .8z',
    glyph: 'm5.6 9.3 2.3 2.3 4.6-4.9',
  },
  warn: {
    ground: 'bg-g-warn-tint',
    icon: 'text-g-warn',
    shape: 'M7.7 1.9a1.5 1.5 0 0 1 2.6 0l6.7 11.8a1.5 1.5 0 0 1-1.3 2.3H2.3A1.5 1.5 0 0 1 1 13.7z',
    glyph: 'M9 6.2v4M9 12.9v.1',
  },
  danger: {
    ground: 'bg-g-danger-tint',
    icon: 'text-g-danger',
    shape: 'M5.7 1h6.6L17 5.7v6.6L12.3 17H5.7L1 12.3V5.7z',
    glyph: 'm6.4 6.4 5.2 5.2m0-5.2-5.2 5.2',
  },
}

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: AlertTone
  /** What happened, in a few words; the children then say the rest. */
  title?: ReactNode
  /** The next step, such as a link or a button. */
  action?: ReactNode
}

/** A message to the person using the app: a tinted ground, the tone's icon and the text. */
export function Alert({ tone = 'ok', title, action, className, children, ...props }: AlertProps) {
  const { ground, icon, shape, glyph } = TONES[tone]
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={['flex items-start gap-2.5 rounded-g-ctl px-3.5 py-3 text-sm text-g-text', ground, className].filter(Boolean).join(' ')}
      {...props}
    >
      <svg viewBox="0 0 18 18" aria-hidden="true" className={`mt-px size-4.5 shrink-0 ${icon}`}>
        <path d={shape} className="fill-current" />
        <path d={glyph} className="fill-none stroke-g-panel stroke-2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="min-w-0 flex-1">
        {title ? <p className="font-bold text-g-heading">{title}</p> : null}
        {children}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}
