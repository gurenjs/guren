// guren-ui: Textarea v3. `guren upgrade` replaces this file only while it is unedited.
import type { TextareaHTMLAttributes } from 'react'

const TEXTAREA_CLASS =
  'w-full rounded-g-ctl border border-g-line-strong bg-g-field px-3 py-2 text-g-text transition sm:text-sm outline-none placeholder:text-g-muted focus:outline-solid focus:outline-2 focus:-outline-offset-1 focus:outline-g-focus aria-invalid:border-g-danger aria-invalid:bg-g-danger-tint disabled:bg-g-raised disabled:text-g-text-2'

/** `aria-invalid` turns the border and the ground to the danger tone. */
export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={[TEXTAREA_CLASS, className].filter(Boolean).join(' ')} {...props} />
}
