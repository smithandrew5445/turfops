import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

// The shadcn/ui class merger, and the reason a variant can be overridden at a call site
// without an `!important`: twMerge resolves conflicting Tailwind utilities last-wins
// instead of letting both land in the class attribute and CSS source order decide.
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
