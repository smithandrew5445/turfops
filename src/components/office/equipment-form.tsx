'use client'

// 'use client' IS JUSTIFIED, AND IT IS NOT WHAT MAKES THE FORM WORK.
//
// Required justification per docs/standards.md § React and Next.js. Three things need a client
// boundary and none of them is load-bearing for submitting:
//
//   useActionState — holds the failure Result across attempts so each field error renders inline
//                    against the input that caused it, and preserves every typed value.
//   useFormStatus  — drives the disable-on-submit and the visible pending label.
//   useState(category) — shows the deck-width input only for a mower, and the carrier picker's
//                    hint. This is progressive polish, see below.
//
// WITHOUT JAVASCRIPT THIS FORM STILL SUBMITS. `<form action={serverAction}>` is a native form POST
// through Next's progressive-enhancement path (ADR-0002). The hooks degrade to "no inline errors,
// no pending state", and the category-dependent deck field degrades to ALWAYS VISIBLE — which is
// the safe direction, because a hidden required input is unfillable while a visible irrelevant one
// is merely ignored (and the Zod cross-field rule rejects a deck on a truck either way).
//
// EVERY VALIDATION HERE IS A CONVENIENCE. The authority is `createEquipmentSchema` /
// `updateEquipmentSchema` on the server, because a Server Action is a public URL and a narrowed
// dropdown protects nothing.

import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitEquipmentForm, type EquipmentFormState } from '@/actions/equipment'
import { Button, LinkButton } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import {
  CARRIER_CATEGORIES,
  EQUIPMENT_CATEGORY_GROUPS,
  EQUIPMENT_CATEGORY_LABEL,
  EQUIPMENT_STATUSES,
  EQUIPMENT_STATUS_LABEL,
  hasDeck,
  type CarrierOption,
  type EquipmentCategory,
  type EquipmentFormValues,
} from './equipment-list-view-model'

const ERROR_REGION_ID = 'equipment-form-error'

const EMPTY: EquipmentFormState = {}

// ---------------------------------------------------------------------------
// The category picker — judgement call 1
// ---------------------------------------------------------------------------

// A NATIVE <select> WITH FIVE <optgroup>s, not a two-step group-then-value control.
//
// The ticket forbids a flat wall of 21 radio buttons and leaves the mechanism to me. Both
// candidates satisfy "grouped"; this is why the select wins on THIS screen.
//
//  1. THE CONTEXT IS AN OFFICE DESKTOP, not a gloved tablet in glare. A native select on desktop
//     opens as a scannable list with bold group headers, supports type-ahead ("tr" jumps to
//     trimmer), and is one tab stop in a form that has eleven. A two-step control is two
//     interactions and two tab stops for a field the operator fills once per machine, and it
//     costs a state transition where a keyboard user currently has none.
//
//  2. IT IS THE HTML THAT ALREADY MEANS THIS. `<optgroup label>` is announced by every screen
//     reader as the group name plus the option, which is exactly the semantics a two-step control
//     would have to rebuild with aria-controls and a live region (docs/standards.md: semantic HTML
//     first, ARIA only when it is not enough).
//
//  3. IT WORKS WITH NO JAVASCRIPT. A two-step picker cannot — step two's options depend on step
//     one, so without JS it either ships all 21 anyway (the wall we were avoiding) or ships
//     nothing. This form's whole no-JS story rests on the controls being native.
//
//  4. EDITING IS THE COMMON CASE, and a select shows the CURRENT value in one glance without
//     opening anything. A two-step control has to render "Snow → Plow blade" as breadcrumbs or
//     lose the answer.
//
// WHERE THIS WOULD BE THE WRONG CALL, stated so the next person can tell: on a crew-facing mobile
// screen a native select is a poor target and a two-step list of large tap areas is better
// (field-scout's 48px floor). If an equipment picker ever lands on the tablet — TURF-033 —
// it should not reuse this control.

function CategorySelect({
  value,
  onChange,
  isInvalid,
  describedBy,
}: {
  value: EquipmentCategory
  onChange: (next: EquipmentCategory) => void
  isInvalid: boolean
  describedBy?: string
}) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor="equipment-category"
        className="block font-display text-sm font-bold tracking-wide text-ink"
      >
        What kind of machine
      </label>
      <p id="equipment-category-hint" className="text-sm text-ink-muted">
        A class, not a model name — the right-sizing comparison groups by it.
      </p>
      <select
        id="equipment-category"
        name="category"
        required
        value={value}
        onChange={(event) => {
          // The cast is safe by construction: every <option> value below comes from
          // EQUIPMENT_CATEGORIES, and the server re-parses the value regardless.
          onChange(event.target.value as EquipmentCategory)
        }}
        aria-invalid={isInvalid || undefined}
        aria-describedby={['equipment-category-hint', describedBy].filter(Boolean).join(' ')}
        className={`min-h-touch w-full rounded-sm border-2 bg-surface px-3 text-base text-ink ${
          isInvalid ? 'border-danger' : 'border-hairline-strong'
        }`}
      >
        {EQUIPMENT_CATEGORY_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.categories.map((category) => (
              <option key={category} value={category}>
                {EQUIPMENT_CATEGORY_LABEL[category]}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared select shell
// ---------------------------------------------------------------------------

function SelectField({
  id,
  name,
  label,
  hint,
  defaultValue,
  isInvalid,
  describedBy,
  children,
}: {
  id: string
  name: string
  label: string
  hint?: string
  defaultValue?: string
  isInvalid?: boolean
  describedBy?: string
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

/** A field-level error message. Rendered beside its input, and pointed at by aria-describedby, so
 *  it is announced when the control is reached rather than only visible. */
function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

function SubmitButton({ isEdit }: { isEdit: boolean }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="lg" disabled={pending}>
      {pending ? 'Saving…' : isEdit ? 'Save changes' : 'Add to the fleet'}
    </Button>
  )
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

export function EquipmentForm({
  machine,
  carrierOptions,
  divisions,
}: {
  /** Null when creating. */
  machine: EquipmentFormValues | null
  carrierOptions: readonly CarrierOption[]
  divisions: readonly { id: string; name: string }[]
}) {
  const isEdit = machine !== null

  // The Server Action is passed STRAIGHT to useActionState — no client-side wrapper that reads
  // FormData, because a wrapper is exactly what would stop working with JS disabled. Next's
  // progressive-enhancement path posts this form natively to the same action.
  const [state, formAction] = useActionState(submitEquipmentForm, EMPTY)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}

  const [category, setCategory] = useState<EquipmentCategory>(machine?.category ?? 'mower_stander')

  // A carrier cannot itself be carried by the thing it is carrying, and more simply: offering
  // "what does this truck ride on" is confusing enough that the hint below names the one real
  // case (a pusher box on a skid steer that lives on a trailer) rather than hiding the field.
  const isCarrier = CARRIER_CATEGORIES.includes(category)

  return (
    <form action={formAction} noValidate className="mt-6 max-w-2xl space-y-6">
      {/*
        THE ERROR REGION IS ALWAYS IN THE DOM, and that is deliberate. A live region inserted at
        the same moment its text appears is frequently not announced at all — the screen reader has
        nothing to observe changing. An empty container that later fills is announced reliably
        (docs/standards.md § Accessibility: errors announced, not just coloured red).
      */}
      <div id={ERROR_REGION_ID} role="alert" aria-live="assertive">
        {error ? (
          <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
            {error.message}
          </p>
        ) : null}
      </div>

      {/* The id rides as a hidden field rather than being closed over, so the action receives it
          through the same FormData whether the bundle has loaded or not. It is client-supplied
          input and is trusted exactly as little as a query parameter — `updateEquipmentSchema`
          re-parses it as a uuid and `updateEquipment` re-authorizes. */}
      {isEdit ? <input type="hidden" name="id" value={machine.id} /> : null}

      <TextField
        id="equipment-name"
        name="name"
        label="What the crew calls it"
        hint="The name used over the radio — “Truck 3”, “the 52 stander”. This has to be unique."
        required
        maxLength={200}
        defaultValue={machine?.name ?? ''}
        describedBy={fields.name ? 'equipment-name-error' : undefined}
        isInvalid={fields.name !== undefined}
      />
      <FieldError id="equipment-name-error" message={fields.name} />

      <CategorySelect
        value={category}
        onChange={setCategory}
        isInvalid={fields.category !== undefined}
        describedBy={fields.category ? 'equipment-category-error' : undefined}
      />
      <FieldError id="equipment-category-error" message={fields.category} />

      {/*
        THE FOUR-STATE LIFECYCLE, AND THERE IS NO DELETE BUTTON ANYWHERE ON THIS FORM.
        A machine is never deleted because history joins to it —
        `crew_equipment_assignments.equipment_id` is `on delete restrict` precisely because that
        row is the evidence behind a right-sizing decision. Disposal is `Sold` or `Retired`, and
        both are here. `In the shop` is the state a boolean would have lost and the one the office
        looks at most in July.
      */}
      <SelectField
        id="equipment-status"
        name="status"
        label="Status"
        hint="A machine is never deleted — history joins to it. Sold and Retired keep the record."
        defaultValue={machine?.status ?? 'active'}
        isInvalid={fields.status !== undefined}
        describedBy={fields.status ? 'equipment-status-error' : undefined}
      >
        {EQUIPMENT_STATUSES.map((status) => (
          <option key={status} value={status}>
            {EQUIPMENT_STATUS_LABEL[status]}
          </option>
        ))}
      </SelectField>
      <FieldError id="equipment-status-error" message={fields.status} />

      {/*
        THE CARRIER RELATIONSHIP — the part a flat form cannot express, and the part a naive form
        gets wrong in the specific way the ticket names.

        FOUR THINGS THIS CONTROL HAS TO GET RIGHT:

        1. "Nothing — free-standing" IS THE FIRST OPTION AND IT IS SELECTED BY DEFAULT. It is
           August: the plows are off the trucks and on a stand in the shop, and both seeded plows
           have a null parent because that is the TRUE state (green-thumb, 2026-08-21). Nothing
           here nags about it, marks the record incomplete, or shows a progress meter.

        2. THE RELATIONSHIP IS CLEARABLE, because selecting that first option writes null. A form
           that could only ever SET a parent leaves the record claiming a blade is mounted in July,
           which is the orphan-plow failure inverted and worse.

        3. ONLY CARRIERS ARE OFFERED — trucks, trailers, skid steers. The query filters the options
           by category and the ACTION re-checks the chosen row's category, because the DB check
           stops the one-step self-cycle and explicitly nothing else. Somebody could otherwise
           mount Truck 2 on the Stihl trimmer with a hand-made POST.

        4. THE ROW BEING EDITED IS NOT IN THE LIST. `getCarrierOptions` excludes it, so the option
           the ticket forbids is never rendered; `equipment_no_self_parent` and the action's parse
           are the backstops.
      */}
      <SelectField
        id="equipment-parent"
        name="parentEquipmentId"
        label="Rides on / mounted to"
        hint={
          isCarrier
            ? 'Usually nothing — a truck or trailer is what other gear rides on. Set this only for the real nesting case, like a pusher box on a skid steer that lives on a trailer.'
            : 'Leave this as free-standing when the machine is on a stand in the shop. That is a real state, not missing information.'
        }
        defaultValue={machine?.parentEquipmentId ?? ''}
        isInvalid={fields.parentEquipmentId !== undefined}
        describedBy={fields.parentEquipmentId ? 'equipment-parent-error' : undefined}
      >
        <option value="">Nothing — free-standing</option>
        {carrierOptions.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </SelectField>
      <FieldError id="equipment-parent-error" message={fields.parentEquipmentId} />

      <SelectField
        id="equipment-division"
        name="divisionId"
        label="Division"
        // A pickup or a trailer belongs to no division, so "None" is a real answer rather than a
        // placeholder — the column is nullable for that reason.
        hint="A plow belongs to Snow and a stander to Lawncare, but a truck or a trailer belongs to neither."
        defaultValue={machine?.divisionId ?? ''}
        isInvalid={fields.divisionId !== undefined}
        describedBy={fields.divisionId ? 'equipment-division-error' : undefined}
      >
        <option value="">None</option>
        {divisions.map((division) => (
          <option key={division.id} value={division.id}>
            {division.name}
          </option>
        ))}
      </SelectField>
      <FieldError id="equipment-division-error" message={fields.divisionId} />

      {/*
        DECK WIDTH, SHOWN ONLY FOR A MOWER — mirroring `equipment_deck_width_mowers_only`. Without
        JS the field is always rendered (see the boundary note at the top), and the server rejects
        a deck on a truck either way, so hiding it is a convenience rather than the enforcement.
        THE right-sizing dimension, which is why it is a column and not part of the name.
      */}
      {hasDeck(category) ? (
        <>
          <TextField
            id="equipment-deck"
            name="deckWidthInches"
            label="Deck width (inches)"
            hint="Whole inches — 21, 36, 48, 52, 61, 72. This is the dimension right-sizing compares."
            type="number"
            inputMode="numeric"
            min={12}
            max={200}
            step={1}
            defaultValue={machine?.deckWidthInches ?? ''}
            describedBy={fields.deckWidthInches ? 'equipment-deck-error' : undefined}
            isInvalid={fields.deckWidthInches !== undefined}
          />
          <FieldError id="equipment-deck-error" message={fields.deckWidthInches} />
        </>
      ) : (
        // The value still has to reach the server on a category change, or switching a mower to a
        // truck would leave the old deck width in the row and trip the check constraint.
        <input type="hidden" name="deckWidthInches" value="" />
      )}

      <fieldset className="space-y-4 rounded-md border border-hairline px-4 py-4">
        <legend className="px-1 font-display text-sm font-bold text-ink">
          Paperwork identity
        </legend>
        <p className="text-sm text-ink-muted">
          All optional — nobody has the serial number to hand when they are adding a trimmer to the
          list at 6am.
        </p>

        <TextField
          id="equipment-make"
          name="make"
          label="Make"
          maxLength={120}
          defaultValue={machine?.make ?? ''}
          isInvalid={fields.make !== undefined}
        />
        <FieldError id="equipment-make-error" message={fields.make} />

        <TextField
          id="equipment-model"
          name="model"
          label="Model"
          maxLength={120}
          defaultValue={machine?.model ?? ''}
          isInvalid={fields.model !== undefined}
        />
        <FieldError id="equipment-model-error" message={fields.model} />

        <TextField
          id="equipment-year"
          name="year"
          label="Model year"
          // MODEL year, not purchase year: a 2019 mower bought used in 2023 is a 2019 machine, and
          // that is what a dealer, an insurer and a resale listing all ask for.
          hint="The year the machine was built, not the year it was bought."
          type="number"
          inputMode="numeric"
          min={1900}
          max={2100}
          step={1}
          defaultValue={machine?.year ?? ''}
          describedBy={fields.year ? 'equipment-year-error' : undefined}
          isInvalid={fields.year !== undefined}
        />
        <FieldError id="equipment-year-error" message={fields.year} />

        <TextField
          id="equipment-serial"
          name="serialNumber"
          label="Serial number"
          maxLength={120}
          defaultValue={machine?.serialNumber ?? ''}
          isInvalid={fields.serialNumber !== undefined}
        />
        <FieldError id="equipment-serial-error" message={fields.serialNumber} />
      </fieldset>

      {/*
        MONEY, ON AN OFFICE-ONLY SCREEN. This form is behind `equipment:write`, which crew is
        forbidden by a module-load invariant (src/lib/auth/roles.ts) — there is no crew-reachable
        surface in this ticket at all.

        PURCHASE PRICE AND PURCHASE DATE ONLY. Both are facts the owner genuinely has — he signed
        the check. There is deliberately NO cost-per-hour field here and none may be added: read
        ADR-0014 before reaching for one. Hours are unmeasured on most of this fleet (trimmer,
        blower, trailer, plow, V-box and leaf loader have no meter at all), so a per-hour figure
        would be price ÷ guessed life ÷ guessed hours — three guesses erring in the SAME direction,
        rendered to the penny, laundering themselves into an authority the owner would trust over
        his own gut.
      */}
      <fieldset className="space-y-4 rounded-md border border-hairline px-4 py-4">
        <legend className="px-1 font-display text-sm font-bold text-ink">What it cost</legend>

        <TextField
          id="equipment-price"
          name="purchasePrice"
          label="Purchase price"
          hint="Leave blank if you don’t remember. Blank means “not recorded”, which is different from zero."
          // `text` with a decimal inputMode, not `type="number"`: a number input's value is a
          // float in the browser's model and the parse expects an exact decimal string
          // (ADR-0005). It also lets the operator paste "11,200" and be told, rather than having
          // the field silently refuse the keystroke.
          type="text"
          inputMode="decimal"
          defaultValue={machine?.purchasePrice ?? ''}
          describedBy={fields.purchasePrice ? 'equipment-price-error' : undefined}
          isInvalid={fields.purchasePrice !== undefined}
        />
        <FieldError id="equipment-price-error" message={fields.purchasePrice} />

        <TextField
          id="equipment-purchase-date"
          name="purchaseDate"
          label="Purchase date"
          // A calendar date, not an instant: the answer is "March 2024", never 14:05Z.
          hint="Roughly when it was bought. A date, not a time."
          type="date"
          defaultValue={machine?.purchaseDate ?? ''}
          describedBy={fields.purchaseDate ? 'equipment-purchase-date-error' : undefined}
          isInvalid={fields.purchaseDate !== undefined}
        />
        <FieldError id="equipment-purchase-date-error" message={fields.purchaseDate} />
      </fieldset>

      <div className="space-y-1.5">
        <label
          htmlFor="equipment-notes"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          Notes
        </label>
        <textarea
          id="equipment-notes"
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={machine?.notes ?? ''}
          aria-invalid={fields.notes !== undefined || undefined}
          className="w-full rounded-sm border-2 border-hairline-strong bg-surface px-3.5 py-2 text-base text-ink"
        />
        <FieldError id="equipment-notes-error" message={fields.notes} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* A real <button type="submit"> inside a <form>, so Enter submits from any field with no
            keydown handler. That is the browser's behaviour and it is worth not breaking. */}
        <SubmitButton isEdit={isEdit} />
        <LinkButton href="/equipment" variant="outline" size="lg">
          Cancel
        </LinkButton>
      </div>
    </form>
  )
}
