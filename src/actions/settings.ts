'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { eq } from 'drizzle-orm'

import { createResendDomains, emailApiKey } from '@/adapters/notifier/email-resend'
import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { businessSettings, messageTemplates } from '@/db/schema/messages'
import { isMessageKind, MESSAGES } from '@/lib/messages'
import { err, ok, type Result } from '@/lib/result'
import { getSettings } from '@/messaging/outbox'

import { type FormState, invalid, typedValues } from './form-state'
import { businessSettingsSchema, domainOf, messageTemplateSchema } from './settings.schema'

// THE OWNER'S CONTROLS (TURF-090): who the business is, what customers are told, and whether at all.

async function saveSettings(values: Partial<typeof businessSettings.$inferInsert>): Promise<void> {
  const current = await getSettings(db)
  const next = { ...values, updatedAt: new Date() }
  await db
    .insert(businessSettings)
    .values({ ...current, ...next, id: 1 })
    .onConflictDoUpdate({ target: businessSettings.id, set: next })
  revalidatePath('/settings', 'layout')
}

export async function saveBusiness(input: unknown): Promise<Result<null>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  const parsed = businessSettingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const before = await getSettings(db)
  const isSameDomain =
    before.email !== null && parsed.data.email !== null && domainOf(before.email) === domainOf(parsed.data.email)
  await saveSettings({
    ...parsed.data,
    // A new domain has to be proved again. Anything else would send as a domain nobody checked.
    ...(isSameDomain ? {} : { emailDomainId: null, emailDomainVerified: false, emailDnsRecords: null }),
  })
  return ok(null)
}

/** Registers the domain the first time, and looks for the records every time after. */
export async function checkEmailDomain(): Promise<Result<{ isVerified: boolean }>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  const settings = await getSettings(db)
  if (settings.email === null) {
    return err({ code: 'NO_BUSINESS_EMAIL', message: 'Add your business email first, then save.' })
  }
  const apiKey = emailApiKey()
  if (apiKey === null) {
    return err({ code: 'EMAIL_NOT_AVAILABLE', message: 'This copy of the app isn’t connected to an email service.' })
  }
  const domains = createResendDomains(apiKey)
  const domain =
    settings.emailDomainId === null
      ? await domains.register(domainOf(settings.email))
      : await domains.check(settings.emailDomainId)
  if (!domain.ok) return domain
  await saveSettings({
    emailDomainId: domain.data.id,
    emailDomainVerified: domain.data.isVerified,
    emailDnsRecords: domain.data.records,
  })
  return ok({ isVerified: domain.data.isVerified })
}

export async function setMessagesOn(isOn: boolean): Promise<Result<null>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  await saveSettings({ messagesOn: isOn === true })
  return ok(null)
}

export async function setMorningEmailOn(isOn: boolean): Promise<Result<null>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  await saveSettings({ morningEmailOn: isOn === true })
  return ok(null)
}

export async function saveMessage(input: unknown): Promise<Result<null>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  const parsed = messageTemplateSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { kind, ...content } = parsed.data
  await db
    .insert(messageTemplates)
    .values({ kind, ...content })
    .onConflictDoUpdate({ target: messageTemplates.kind, set: { ...content, updatedAt: new Date() } })
  revalidatePath('/settings', 'layout')
  return ok(null)
}

/** Back to our wording, timing and all. */
export async function resetMessage(kind: unknown): Promise<Result<null>> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return auth
  if (!isMessageKind(kind)) return err({ code: 'UNKNOWN_MESSAGE', message: 'That message could not be found.' })
  await db.delete(messageTemplates).where(eq(messageTemplates.kind, kind))
  revalidatePath('/settings', 'layout')
  return ok(null)
}

export async function submitBusinessForm(previous: FormState, formData: FormData): Promise<FormState> {
  const values = typedValues(formData)
  const attempt = (previous.attempt ?? 0) + 1
  const result = await saveBusiness(values)
  return result.ok ? { attempt, done: 'Saved.' } : { attempt, error: result.error, values }
}

export async function submitDomainForm(previous: FormState): Promise<FormState> {
  const attempt = (previous.attempt ?? 0) + 1
  const result = await checkEmailDomain()
  if (!result.ok) return { attempt, error: result.error }
  return {
    attempt,
    done: result.data.isVerified
      ? 'Your email is connected.'
      : 'Not connected yet. New records can take a few hours to show up, so check again later.',
  }
}

export async function submitMessageForm(previous: FormState, formData: FormData): Promise<FormState> {
  const values = typedValues(formData)
  const result = await saveMessage(values)
  if (!result.ok) return { attempt: (previous.attempt ?? 0) + 1, error: result.error, values }
  redirect('/settings')
}

export async function submitResetMessageForm(formData: FormData): Promise<void> {
  const kind = formData.get('kind')
  await resetMessage(kind)
  if (isMessageKind(kind) && MESSAGES[kind]) redirect(`/settings/messages/${kind}`)
}

export async function submitMessagesSwitch(formData: FormData): Promise<void> {
  await setMessagesOn(formData.get('turn') === 'on')
}

export async function submitMorningSwitch(formData: FormData): Promise<void> {
  await setMorningEmailOn(formData.get('turn') === 'on')
}
