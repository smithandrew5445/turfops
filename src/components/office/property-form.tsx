'use client'

// THE PROPERTY FORM — create and edit, one component (TURF-010).
//
// JUDGEMENT CALL 3: ONE PAGE, FOUR NAMED FIELDSETS, NO WIZARD AND NO PROGRESSIVE DISCLOSURE.
//
// TURF-010 lists nine fields including four free-text areas, which is enough to make a wizard
// tempting. It would be wrong here:
//
//  1. THIS IS A DESKTOP OFFICE SCREEN. Density is the affordance, not the cost — the operator can
//     see the whole record at once, tab through it, and answer the questions in whatever order the
//     information arrives in. A wizard imposes an order on information that has no order.
//  2. EDITING IS THE COMMON CASE AND IT IS PARTIAL. The frequent edit is "the gate code changed"
//     or "that estimate is 10 minutes light". On one page that is open → scroll → change → save.
//     Behind three steps it is open → next → next → change → save, and a step the operator has to
//     click through carries a real risk of them changing something on the way past.
//  3. THE FIELDS ARE ALL OPTIONAL EXCEPT THE ADDRESS AND THE ACCOUNT. A wizard's implicit promise
//     is that each step must be completed; eight of these eleven inputs can legitimately stay
//     blank forever, and gating them behind "next" makes blank feel like unfinished. The owner
//     adding a property from a phone call has the address and nothing else, and that is a complete
//     record.
//  4. PROGRESSIVE DISCLOSURE WOULD HIDE THE FIELD THAT MATTERS MOST. Crew notes and the three
//     high-stakes flags are the most valuable data on this form; any "show advanced" affordance
//     puts them one click from invisible.
//
// SO: one page, but GROUPED, because eleven ungrouped inputs is a wall. The four fieldsets are the
// four questions the operator is actually answering — where is it, what is it, how do we get in,
// what should the crew know — and each `<legend>` is a real landmark a screen reader can navigate
// by. That is semantic grouping doing the work a wizard's steps would have done, at no interaction
// cost.
//
// FIELD ORDER IS THE ORDER THE INFORMATION ARRIVES IN, not the column order: the account and the
// address come off the phone call first, the measurements come from the first site visit, and the
// crew notes accumulate over a season.
//
// 'use client' IS JUSTIFIED and it is not what makes the form submit. Same contract as
// equipment-form.tsx: useActionState for inline errors, useFormStatus for the pending label.
// `<form action={serverAction}>` is a native POST through Next's progressive-enhancement path
// (ADR-0002), so this works with the bundle unloaded — the hooks degrade to no inline errors.
//
// EVERY VALIDATION HERE IS A CONVENIENCE. The authority is `createPropertySchema` /
// `updatePropertySchema` on the server, because a Server Action is a public URL and a narrowed
// dropdown protects nothing.
//
// THERE IS NO MONEY ON THIS FORM, and that is a fact about the table rather than a redaction:
// `properties` carries no money column — pricing lives on agreements and visits. Nothing here goes
// through formatMicros or formatRate because there is nothing money-shaped to format.
//
// THERE IS ALSO NO DERIVED NUMBER. Turf area and the service-time estimate both feed job costing,
// and both are typed by the owner, so both are honest. Deliberately absent: any "minutes per 1,000
// sq ft", any implied hourly rate, any efficiency figure computed from the two — read ADR-0014
// before adding one. The record SHOWS the measured average beside the estimate, which is the
// honest version of that comparison, and it belongs on the record rather than in a form where it
// would be round-tripped back into the column.

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitPropertyForm, type PropertyFormState } from '@/actions/properties'
import {
  PROPERTY_TYPES,
  PROPERTY_TYPE_LABEL,
  NO_SALT_ALTERNATIVES,
  NO_SALT_ALTERNATIVE_LABEL,
} from '@/actions/properties.schema'
import { Button, LinkButton } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import type { CustomerOption, PropertyFormValues } from './property-view-model'

const ERROR_REGION_ID = 'property-form-error'

const EMPTY: PropertyFormState = {}

/** A field-level error message. Rendered beside its input and pointed at by aria-describedby, so it
 *  is announced when the control is reached rather than only visible. */
function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

function Fieldset({
  legend,
  hint,
  children,
}: {
  legend: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <fieldset className="space-y-4 rounded-md border border-hairline px-4 py-4">
      <legend className="px-1 font-display text-sm font-bold text-ink">{legend}</legend>
      {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
      {children}
    </fieldset>
  )
}

function SelectField({
  id,
  name,
  label,
  hint,
  defaultValue,
  isInvalid,
  describedBy,
  required,
  children,
}: {
  id: string
  name: string
  label: string
  hint?: string
  defaultValue?: string
  isInvalid?: boolean
  describedBy?: string
  required?: boolean
  children: React.ReactNode
}) {
  const hintId = hint ? `${id}-hint` : undefined
  const described = [hintId, describedBy].filter(Boolean).join(' ') || undefined
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue}
        aria-invalid={isInvalid || undefined}
        aria-describedby={described}
        className={`min-h-touch w-full rounded-sm border-2 bg-surface px-3 text-base text-ink ${
          isInvalid ? 'border-danger' : 'border-hairline-strong'
        }`}
      >
        {children}
      </select>
    </div>
  )
}

/** A multi-line note. Its own control rather than a `TextField`, because newlines are the point on
 *  every one of these columns (TURF-002) — the schema normalises CRLF and trims only the ends. */
function NoteField({
  id,
  name,
  label,
  hint,
  defaultValue,
  rows = 3,
  isInvalid,
  className,
}: {
  id: string
  name: string
  label: string
  hint?: string
  defaultValue: string
  rows?: number
  isInvalid?: boolean
  className?: string
}) {
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      <textarea
        id={id}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        aria-invalid={isInvalid || undefined}
        aria-describedby={hintId}
        className={`w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 py-2 text-base leading-relaxed text-ink ${className ?? ''}`}
      />
    </div>
  )
}

/** A high-stakes flag. A real checkbox with a real label — these three exist so a dog or a gate
 *  code is not buried in prose (domain-rules §6), and the standing-notes panel floats them above
 *  the free text. */
function FlagCheckbox({
  id,
  name,
  label,
  hint,
  defaultChecked,
}: {
  id: string
  name: string
  label: string
  hint: string
  defaultChecked: boolean
}) {
  return (
    <div className="flex gap-3">
      <input
        id={id}
        name={name}
        type="checkbox"
        defaultChecked={defaultChecked}
        aria-describedby={`${id}-hint`}
        className="mt-0.5 size-5 shrink-0 rounded-sm border-2 border-hairline-strong accent-primary"
      />
      <div className="min-w-0">
        <label htmlFor={id} className="block font-display text-sm font-bold text-ink">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      </div>
    </div>
  )
}

function SubmitButton({ isEdit }: { isEdit: boolean }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="lg" disabled={pending}>
      {pending ? 'Saving…' : isEdit ? 'Save changes' : 'Add the property'}
    </Button>
  )
}

export function PropertyForm({
  property,
  customers,
  /** Preselects the account when the form was reached from a customer context. Once TURF-009 lands,
   *  the customer detail screen passes this and the picker becomes a confirmation rather than a
   *  choice. */
  presetCustomerId,
}: {
  /** Null when creating. */
  property: PropertyFormValues | null
  customers: readonly CustomerOption[]
  presetCustomerId?: string
}) {
  const isEdit = property !== null

  // The Server Action is passed STRAIGHT to useActionState — no client-side wrapper that reads
  // FormData, because a wrapper is exactly what would stop working with JS disabled.
  const [state, formAction] = useActionState(submitPropertyForm, EMPTY)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}

  const cancelHref = isEdit ? `/properties/${property.id}` : '/properties'

  return (
    <form action={formAction} noValidate className="mt-6 max-w-2xl space-y-6">
      {/* THE ERROR REGION IS ALWAYS IN THE DOM. A live region inserted at the same moment its text
          appears is frequently not announced — the screen reader has nothing to observe changing. */}
      <div id={ERROR_REGION_ID} role="alert" aria-live="assertive">
        {error ? (
          <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
            {error.message}
          </p>
        ) : null}
      </div>

      {isEdit ? <input type="hidden" name="id" value={property.id} /> : null}

      <Fieldset
        legend="Where it is"
        hint="Typed by hand. Nothing is looked up — an address that no geocoder knows is still a property a crew can drive to."
      >
        {/*
          THE ACCOUNT PICKER. TURF-010 wants this auto-selected from the customer detail screen,
          which does not exist yet (TURF-009) — so it is a real picker, defaulting to the preset when
          one is passed. Not hidden even when preset: a property filed against the wrong account
          bills the wrong person, and that is worth one visible confirmation.
        */}
        <SelectField
          id="property-customer"
          name="customerId"
          label="Account"
          hint="Who this address bills to. The property is the place; the account is one level up."
          required
          defaultValue={property?.customerId ?? presetCustomerId ?? ''}
          isInvalid={fields.customerId !== undefined}
          describedBy={fields.customerId ? 'property-customer-error' : undefined}
        >
          <option value="">Choose an account…</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.name}
              {/* A suspended account is OFFERED and LABELLED rather than hidden: the hold governs
                  whether we do the work, not whether the address exists. */}
              {customer.status === 'suspended' ? ' — on hold for non-payment' : ''}
              {customer.status === 'inactive' ? ' — inactive' : ''}
            </option>
          ))}
        </SelectField>
        <FieldError id="property-customer-error" message={fields.customerId} />

        <TextField
          id="property-address1"
          name="addressLine1"
          label="Street address"
          required
          maxLength={200}
          autoComplete="address-line1"
          defaultValue={property?.addressLine1 ?? ''}
          describedBy={fields.addressLine1 ? 'property-address1-error' : undefined}
          isInvalid={fields.addressLine1 !== undefined}
        />
        <FieldError id="property-address1-error" message={fields.addressLine1} />

        <TextField
          id="property-address2"
          name="addressLine2"
          label="Unit or suite"
          hint="Optional."
          maxLength={200}
          autoComplete="address-line2"
          defaultValue={property?.addressLine2 ?? ''}
          isInvalid={fields.addressLine2 !== undefined}
        />
        <FieldError id="property-address2-error" message={fields.addressLine2} />

        <TextField
          id="property-city"
          name="city"
          label="City"
          required
          maxLength={120}
          autoComplete="address-level2"
          defaultValue={property?.city ?? ''}
          describedBy={fields.city ? 'property-city-error' : undefined}
          isInvalid={fields.city !== undefined}
        />
        <FieldError id="property-city-error" message={fields.city} />

        {/* Two short fields side by side: a state code and a ZIP are 2 and 5 characters, and giving
            each a full row would push the notes below the fold for no gain. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <TextField
              id="property-state"
              name="state"
              label="State"
              hint="Two letters — IN, OH, MI."
              required
              maxLength={2}
              autoComplete="address-level1"
              // `size` is a hint to the browser about the expected content width, not a max; the
              // maxLength above is the actual limit.
              size={4}
              defaultValue={property?.state ?? ''}
              describedBy={fields.state ? 'property-state-error' : undefined}
              isInvalid={fields.state !== undefined}
            />
            <FieldError id="property-state-error" message={fields.state} />
          </div>

          <div className="space-y-1.5">
            <TextField
              id="property-zip"
              name="postalCode"
              label="ZIP code"
              hint="Five digits, or ZIP+4."
              required
              // `text` with a numeric inputMode rather than `type="number"`: a ZIP is an
              // identifier, not a quantity — `type="number"` would offer a spinner, strip a
              // leading zero, and reject the hyphen in a ZIP+4.
              type="text"
              inputMode="numeric"
              maxLength={10}
              autoComplete="postal-code"
              defaultValue={property?.postalCode ?? ''}
              describedBy={fields.postalCode ? 'property-zip-error' : undefined}
              isInvalid={fields.postalCode !== undefined}
            />
            <FieldError id="property-zip-error" message={fields.postalCode} />
          </div>
        </div>

        <TextField
          id="property-label"
          name="label"
          label="Label"
          hint="Optional shorthand — “Main St entrance”, “pool area”. An HOA can have six properties on one street."
          maxLength={200}
          defaultValue={property?.label ?? ''}
          isInvalid={fields.label !== undefined}
        />
        <FieldError id="property-label-error" message={fields.label} />
      </Fieldset>

      <Fieldset
        legend="What it is"
        // The honest framing of two numbers that feed job costing: they are the owner's own
        // estimates, and the record shows the measured average next to the estimate rather than
        // computing anything from it here (ADR-0014).
        hint="Both numbers are your estimate, and both stay blank until you have one. The property record shows what the work actually took beside your estimate, so you can see whether it needs revising."
      >
        <SelectField
          id="property-type"
          name="type"
          label="Kind of place"
          hint="Commercial and municipal work carries different access rules and different snow expectations."
          defaultValue={property?.type ?? 'residential'}
          isInvalid={fields.type !== undefined}
          describedBy={fields.type ? 'property-type-error' : undefined}
        >
          {PROPERTY_TYPES.map((type) => (
            <option key={type} value={type}>
              {PROPERTY_TYPE_LABEL[type]}
            </option>
          ))}
        </SelectField>
        <FieldError id="property-type-error" message={fields.type} />

        <TextField
          id="property-turf"
          name="turfAreaSqft"
          label="Turf area (sq ft)"
          hint="The mowed area, not the lot size. Whole square feet — a rough figure off a measuring wheel or a satellite view is fine."
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          defaultValue={property?.turfAreaSqft ?? ''}
          describedBy={fields.turfAreaSqft ? 'property-turf-error' : undefined}
          isInvalid={fields.turfAreaSqft !== undefined}
        />
        <FieldError id="property-turf-error" message={fields.turfAreaSqft} />

        <TextField
          id="property-minutes"
          name="estimatedServiceMinutes"
          label="Service time estimate (minutes)"
          hint="How long you expect a visit here to take, for quoting and route planning. Not what it actually took — that comes off the crew's arrival and departure."
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          step={1}
          defaultValue={property?.estimatedServiceMinutes ?? ''}
          describedBy={fields.estimatedServiceMinutes ? 'property-minutes-error' : undefined}
          isInvalid={fields.estimatedServiceMinutes !== undefined}
        />
        <FieldError id="property-minutes-error" message={fields.estimatedServiceMinutes} />
      </Fieldset>

      <Fieldset
        legend="Getting in and getting around"
        hint="What stops a crew from starting. All of it shows on the field screen."
      >
        <NoteField
          id="property-gate"
          name="gateDetails"
          label="Gate and access"
          hint="Where the gate is and how it opens. Put the code here and tick the flag below so it surfaces first."
          defaultValue={property?.gateDetails ?? ''}
          isInvalid={fields.gateDetails !== undefined}
        />
        <FieldError id="property-gate-error" message={fields.gateDetails} />

        <NoteField
          id="property-parking"
          name="parkingNotes"
          label="Parking"
          hint="Where the truck and trailer go. A trailer that cannot turn around is a visit that does not happen."
          defaultValue={property?.parkingNotes ?? ''}
          isInvalid={fields.parkingNotes !== undefined}
        />
        <FieldError id="property-parking-error" message={fields.parkingNotes} />

        <NoteField
          id="property-obstacles"
          name="obstacles"
          label="Obstacles"
          hint="Septic lids, irrigation heads, tree rings, a swing set. The things that get hit."
          defaultValue={property?.obstacles ?? ''}
          isInvalid={fields.obstacles !== undefined}
        />
        <FieldError id="property-obstacles-error" message={fields.obstacles} />

        <NoteField
          id="property-slope"
          name="slopeNotes"
          label="Slope"
          hint="Anything a rider should not be on. This is a safety note, not a preference."
          defaultValue={property?.slopeNotes ?? ''}
          isInvalid={fields.slopeNotes !== undefined}
        />
        <FieldError id="property-slope-error" message={fields.slopeNotes} />
      </Fieldset>

      <Fieldset
        legend="What the crew needs to know"
        hint="The laminated card in the truck. Read on every visit to this property."
      >
        {/*
          THE THREE FLAGS COME FIRST, ABOVE the free text, mirroring how the standing-notes panel
          renders them. They exist as columns precisely so a dog or a no-salt request is not buried
          in prose (domain-rules §6), and putting them under the textarea here would invite the
          operator to type the warning and never tick the box.
        */}
        <FlagCheckbox
          id="property-flag-code"
          name="requiresAccessCode"
          label="Needs an access code"
          hint="Surfaces the gate details at the top of the crew's screen before they get out of the truck."
          defaultChecked={property?.requiresAccessCode ?? false}
        />
        <FlagCheckbox
          id="property-flag-animal"
          name="hasAnimalWarning"
          label="Animal on the property"
          hint="Shown as a warning the crew has to read. Tick it for a friendly dog too — the risk is the gate, not the bite."
          defaultChecked={property?.hasAnimalWarning ?? false}
        />
        <FlagCheckbox
          id="property-flag-no-salt"
          name="isNoSalt"
          label="No salt"
          hint="Salting here is a liability event — pets and plantings. The crew screen shows this above everything else; it does not stop them working, because freezing rain on a front walk has to beat a flower bed."
          defaultChecked={property?.isNoSalt ?? false}
        />

        {/*
          WHAT THEY WILL ACCEPT INSTEAD (TURF-028 (a)). The highest-value half of the flag, and the
          reason the checkbox above is not the whole feature: almost nobody refusing salt is asking
          for a sheet of ice — they are protecting a dog's paws, a well, or concrete under warranty,
          and most will take sand or a pet-safe product. Without this field the driver at 4am is
          choosing between violating the flag and leaving a hazard, and that false choice is what
          ADR-0016 turns on.

          ALWAYS RENDERED, not revealed by the checkbox. This form ships zero client JS, and the
          disclosure is not worth becoming the exception — the schema and the check constraint both
          reject an alternative without the flag, so a mismatch is a stated field error rather than
          a silently stored contradiction.

          Asked as a sales question, because it is one: it belongs in a fall agreement conversation
          with the customer, not in a decision a driver makes alone in the dark.
        */}
        <SelectField
          id="property-no-salt-alternative"
          name="noSaltAlternative"
          label="If no salt, what may the crew use?"
          hint="Ask at agreement time. Most customers who refuse salt will accept sand, grit, or a pet-safe de-icer — and some keep their own product on site."
          defaultValue={property?.noSaltAlternative ?? 'none'}
          isInvalid={fields.noSaltAlternative !== undefined}
          describedBy={
            fields.noSaltAlternative ? 'property-no-salt-alternative-error' : undefined
          }
        >
          {NO_SALT_ALTERNATIVES.map((value) => (
            <option key={value} value={value}>
              {NO_SALT_ALTERNATIVE_LABEL[value]}
            </option>
          ))}
        </SelectField>
        <FieldError
          id="property-no-salt-alternative-error"
          message={fields.noSaltAlternative}
        />

        {/*
          WHERE SNOW MAY NOT BE PILED (TURF-037). No checkbox: writing something here IS the flag,
          and a box beside a text field invites one without the other. Free text, because the
          "where" is the content and a picker would lose "not against the neighbour's fence on the
          west side". Like no-salt it never stops the crew working; it is on the route list so the
          driver reads it on approach, which is when the pile is decided.
        */}
        <NoteField
          id="property-snow-pile"
          name="snowPileRestrictions"
          label="Where not to pile snow"
          hint="Leave blank if anywhere sensible is fine. Septic field, hydrant, garage door, a neighbour's sightline, turf that would die — and driveway markers or irrigation heads near the plow line. Shown on snow visits only."
          rows={3}
          defaultValue={property?.snowPileRestrictions ?? ''}
          isInvalid={fields.snowPileRestrictions !== undefined}
        />
        <FieldError id="property-snow-pile-error" message={fields.snowPileRestrictions} />

        {/*
          CREW NOTES, WITH ROOM. Eight rows and a monospace face: these notes are full of gate
          codes where a 1, a 7 and an l must be distinguishable, and the line structure is the
          format — the field screen renders each line separately at arm's length, so a note that
          arrives as a paragraph is a note nobody reads in glare.

          This field is ALSO editable inline on the property record, which is the fast path for the
          one-line 4pm edit. Both write the same column; this one is here so "change the address
          and the notes" is a single save.
        */}
        <NoteField
          id="property-crew-notes"
          name="crewNotes"
          label="Standing notes"
          hint="One thing per line. Line breaks are kept exactly as you type them."
          rows={8}
          className="font-mono text-sm"
          defaultValue={property?.crewNotes ?? ''}
          isInvalid={fields.crewNotes !== undefined}
        />
        <FieldError id="property-crew-notes-error" message={fields.crewNotes} />
      </Fieldset>

      <div className="flex flex-wrap items-center gap-3">
        {/* A real <button type="submit"> inside a <form>, so Enter submits from any field with no
            keydown handler. That is the browser's behaviour and it is worth not breaking. */}
        <SubmitButton isEdit={isEdit} />
        <LinkButton href={cancelHref} variant="outline" size="lg">
          Cancel
        </LinkButton>
      </div>

      {/*
        NO DELETE BUTTON, on either path. A property is the anchor for completed-visit and photo
        evidence and `visits.property_id` points at it. Taking one out of service is a separate,
        confirmed action — not a control sitting beside Save.
      */}
    </form>
  )
}
