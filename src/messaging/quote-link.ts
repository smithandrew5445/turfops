import { requireAuthUrl } from '@/auth/config'

/** Short, because it gets texted. */
export const quoteUrl = (token: string) => `${requireAuthUrl()}/q/${token}`
