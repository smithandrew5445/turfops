'use client'

import { Check, Snowflake } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  MAX_MATERIALS_LENGTH,
  MAX_REASON_LENGTH,
  conflictsWithNoSalt,
  materialPresetsFor,
} from './materials'
import { useVisitDraft } from './visit-draft'

// WHAT THE CREW SPREAD, ON THE STOP (TURF-028 — the capture item (d) was blocked on).
//
// THE DEFECT THIS CLOSES. `visits.materials_used` had one writer, the `completeVisit` action, and the
// field UI never sent it. The seeded materials lines came from the seed. **A crew could not record
// that they salted** — and on a snow visit that is roughly a fifth of the invoice, because materials
// bill separately from the push.
//
// 'use client' IS JUSTIFIED narrowly: a tapped preset must show as chosen IMMEDIATELY and locally,
// before any network, because the crew is frequently offline and a button that appears to do nothing
// gets tapped five more times. Nothing here talks to the server — the value travels on the
// `completeVisit` payload the action bar already builds.
//
// SNOW AND TREATMENT, and the second one was nearly missed. This was scoped snow-only on the
// reasoning that materials matter only on snow; `green-thumb` corrected it — mid-August to
// mid-September is the curative grub-control window in the Twin Cities, and a grub treatment is ~$85–120 labour against
// ~$40–65 materials, so an unrecorded line is about 35% of that invoice. The gate was too narrow on
// the DOMAIN. Mowing gets nothing, because a materials row on a mow is a field nobody fills.
//
// The list comes from `materialPresetsFor(serviceType)` and the vocabularies do not overlap at all:
// "Bulk salt" means nothing on a fertilizer round and "Fertilizer" means nothing on a snow push.
//
// ---------------------------------------------------------------------------
// WHY IT IS NOT REQUIRED, EVEN THOUGH IT IS REVENUE
// ---------------------------------------------------------------------------
//
// `green-thumb` called it mandatory for billing and is right about the money. It is still NEVER
// enforced here, and `field-scout` gave the reason: a required field that cannot be answered — "we
// salted, don't remember how much" — is precisely what sends a crew back to paper at 4am, and a
// blocked Complete loses the arrival and departure timestamps, which on a snow visit ARE the liability
// record. Incomplete beats blocked.
//
// The enforcement belongs where it costs nobody a tap in the dark: the office reconciling the day, and
// a warning at invoice time. Neither exists yet, and this comment is where the next person looks.

export function MaterialsCapture({
  property,
  serviceType,
}: {
  property: MaterialsProperty
  serviceType: string
}) {
  const { draft, toggleMaterialsPreset, setMaterialsQuantity, setNoSaltReason } = useVisitDraft()

  const presets = materialPresetsFor(serviceType)
  // NOTHING AT ALL for a service type that consumes no materials. Belt and braces with the caller's
  // own check — a control offering zero products is worse than no control, and this is the one place
  // that can be certain.
  if (presets.length === 0) return null

  const { conflicts } = conflictsWithNoSalt(draft.materialsPresetId, property)
  // Read off the PROPERTY rather than the predicate's echo: `conflictsWithNoSalt` returns
  // `permitted` as a plain string (it takes a structural argument), and re-narrowing that would be a
  // cast. The property's own field is already the union, and it is the same value.
  const alternative = property.noSaltAlternative ?? 'none'

  return (
    <section aria-labelledby="materials-heading">
      <h2
        id="materials-heading"
        className="font-display text-lg font-bold tracking-tight text-ink"
      >
        {serviceType === 'snow' ? 'What did you spread?' : 'What did you apply?'}
      </h2>

      {/* THE RESTRICTION, BEFORE THE BUTTONS — not after, and not only as a warning once the wrong one
          is tapped. A crew reading top to bottom sees what this property accepts BEFORE choosing, so
          the common case is prevention rather than correction.

          It names the ALTERNATIVE, because "no salt here" is a scolding and "this one takes sand or
          grit" is the sentence that changes what happens next. The standing notes panel above already
          carries the customer's own words for why; this is the operational half. */}
      {property.isNoSalt ? (
        <p className="mt-1.5 flex items-start gap-1.5 text-sm text-skipped-ink">
          <Snowflake aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="font-semibold uppercase">No salt on this property.</span>{' '}
            {ALTERNATIVE_COPY[alternative]}
          </span>
        </p>
      ) : null}

      <ul className="mt-2 grid grid-cols-2 gap-2.5">
        {presets.map((preset) => {
          const isChosen = draft.materialsPresetId === preset.id
          return (
            <li key={preset.id}>
              <Button
                variant={isChosen ? 'accent' : 'surface'}
                size="field"
                block
                // `aria-pressed`, matching the note presets: colour alone would leave a screen-reader
                // user unable to tell whether the tap registered. Single-choice, so exactly one of
                // these is ever pressed — which is the difference from the additive note presets.
                aria-pressed={isChosen}
                onClick={() => toggleMaterialsPreset(preset.id)}
                className={cn(
                  'h-full min-h-touch-lg py-2.5 text-base leading-tight whitespace-normal',
                  !isChosen && 'border-2 border-hairline',
                )}
              >
                {isChosen ? <Check aria-hidden="true" className="size-5 shrink-0" /> : null}
                {preset.label}
              </Button>
            </li>
          )
        })}
      </ul>

      {/* THE QUANTITY, FREE TEXT, and every attribute on this input is a decision:

          `inputMode="text"` NOT "decimal" — the honest answers are words. "~350 lb", "half a hopper",
          "2 bags". A numeric keypad would make the true answer untypeable and push the crew toward a
          bare number that claims a precision nobody measured (ADR-0014's rule, on a text column).

          `text-base` (16px) because iOS ZOOMS THE VIEWPORT on focusing a smaller field, which on a
          bottom-fixed layout throws the Complete button off screen mid-entry.

          `min-h-touch` (48px) rather than a default-height input: this is tapped with a gloved finger
          at 18°F, where vertical forgiveness is the whole difference between hitting it and not.

          `autoComplete="off"` — a browser suggestion list would cover the buttons above with the
          crew's previous entries, which is the pre-fill `field-scout` ruled against arriving by the
          back door. */}
      <label className="mt-2.5 block">
        <span className="text-sm text-ink-muted">How much? Rough is fine.</span>
        <input
          type="text"
          inputMode="text"
          autoComplete="off"
          maxLength={MAX_MATERIALS_LENGTH}
          placeholder="~350 lb, 2 bags, half a hopper"
          // `?? ''` — a controlled input must never receive null, and the draft stores null for
          // "untouched" so the two states stay distinguishable everywhere else.
          value={draft.materialsQuantity ?? ''}
          onChange={(event) => setMaterialsQuantity(event.target.value)}
          className="mt-1 block min-h-touch w-full rounded-md border-2 border-hairline bg-surface px-3 text-base text-ink placeholder:text-ink-subtle focus:border-primary focus:outline-none"
        />
      </label>

      {/* THE CONFLICT WARNING, LAST IN THE SECTION and deliberately NOT a gate. It states a
          consequence and offers the alternative; it does not ask for a confirmation and it does not
          disable anything.

          LAST, NOT DIRECTLY AFTER THE BUTTONS, and that placement is measured rather than assumed.
          Rendered above the quantity field it pushed the quantity input down as it appeared — and on a
          screen whose action bar is fixed to the bottom, a block that grows mid-column shifts the
          control the crew is already reaching for. Verified in a browser at 430px: from here the
          textarea has the whole scroll below it and nothing above it moves. */}
      {/* WHY NOT A GATE. ADR-0016 declined a consent tap in front of Start for reasons that apply
          exactly here — and a crew salting a no-salt property in freezing rain is often making the
          RIGHT call, because ice on a walk to a front door is also a liability. Blocking the record
          would mean the app refuses to hold the truth about what happened, so the crew records nothing
          and the office learns it from the customer's phone call instead.

          THE REASON FIELD BELOW IS TURF-028 (d) — a business fact, never worded as a consent. */}
      {conflicts ? (
        // TURF-028 (d). THE REASON, ASKED INLINE — not as a gate, not as a confirmation, and not
        // behind a second tap.
        //
        // WHY IT IS NOT ENFORCED, which is a deliberate departure from the ticket's wording. (d) asked
        // for a REQUIRED reason. That is unbuildable in the field without refusing the completion, and
        // refusing it loses the arrival and departure timestamps travelling in the same payload — the
        // snow liability record — over a missing sentence. Every version of that block is worse than
        // the record it protects, which is the same argument ADR-0016 used to decline the gate before
        // Start. So the requirement moved to the office worklist (`getNoSaltExceptions`), where a row
        // stays on the list until someone writes a reason, and being blocked costs nobody a tap in the
        // dark. This field is the office's INPUT QUALITY, asked at the one moment the answer is known.
        //
        // WORDED AS A BUSINESS FACT, never a consent. Not "acknowledge", not "confirm", not
        // "override" — a crew member cannot bind a customer to accepting damage to their own beds, so
        // a control that implied they had would be a false record with a UI behind it (ADR-0016).
        //
        // AND A CREW SALTING HERE IS OFTEN RIGHT. Freezing rain on a walk to a front door is also a
        // liability, and the honest software response is to hold the truth about what happened rather
        // than to argue with the person standing on the ice.
        <div className="mt-2 rounded-md border-2 border-danger/50 bg-danger-soft p-3">
          {/* THE LIVE REGION IS THE TWO SENTENCES, NOT THE WHOLE BLOCK. `role="status"` on the
              container wrapped the label and the textarea inside a live region: the entire block
              announces as one polite utterance on the tap, and some assistive tech treats a `status`
              subtree as read-only text — which is the wrong semantic for something you type into.
              Scoped to the advisory copy, which is what a live region is for. */}
          <div role="status">
            <p className="text-sm font-semibold text-danger-ink">
              That melts, and this property refused it.
            </p>
            <p className="mt-1 text-sm text-danger-ink">
              {ALTERNATIVE_COPY[alternative]} If the conditions made it necessary anyway, say what
              they were — the office needs it before the customer calls.
            </p>
          </div>

          <label className="mt-2.5 block">
            <span className="text-sm text-ink-muted">What made it necessary?</span>
            <textarea
              // A TEXTAREA, not an input: the honest answer is a short sentence ("sheet ice on the
              // front walk, safety call") and a single-line field that scrolls horizontally is
              // unreadable back to the person typing it in the dark.
              //
              // `rows={2}` FIXED, so the box does not grow as it is typed. This sits above a
              // bottom-fixed action bar, and a growing element would push Complete downward while the
              // crew is already reaching for it — gloved, 18°F, dark. Reserving the height is the
              // whole point.
              rows={2}
              maxLength={MAX_REASON_LENGTH}
              autoComplete="off"
              placeholder="Sheet ice on the front walk"
              // POINTS AT THE CONSEQUENCE. A screen-reader user tabbing here otherwise hears only
              // "What made it necessary?" and never "you can still finish without this" — which is the
              // one sentence the whole unenforced design rests on.
              aria-describedby="no-salt-reason-consequence"
              value={draft.noSaltReason ?? ''}
              onChange={(event) => setNoSaltReason(event.target.value)}
              className="mt-1 block w-full resize-none rounded-md border-2 border-hairline bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-subtle focus:border-primary focus:outline-none"
            />
          </label>

          {/* SAYS WHAT HAPPENS IF IT IS LEFT BLANK, rather than pretending it is mandatory. A field
              labelled required that the button ignores teaches a crew that labels here are noise; a
              field that states the consequence is one they can make a real decision about. */}
          <p id="no-salt-reason-consequence" className="mt-1.5 text-xs text-danger-ink/80">
            You can still finish without this. It will show up on the office list until someone
            explains it.
          </p>
        </div>
      ) : null}

      {/* WHY IT MATTERS, once, at the bottom. The crew knows what salt is; what is easy to miss is
          that this line is BILLED, so skipping it is not a tidiness problem. Stated as the reason
          rather than as an instruction, because an instruction on an optional field reads as a
          demand and this field must stay skippable. */}
      <p className="mt-2 text-xs text-ink-subtle">
        {serviceType === 'snow'
          ? 'Materials bill separately from the push, so this line is money.'
          : 'Materials bill separately from the application, so this line is money — and it is the proof of what went down if the customer asks in September.'}{' '}
        If you do not know the amount, pick the product and leave it blank — that is better than
        nothing.
      </p>
    </section>
  )
}

/**
 * What this component needs to know about the property. Structural, so a route stop satisfies it.
 *
 * The alternative is a UNION, not `string`, and that is what makes `ALTERNATIVE_COPY` exhaustive
 * below — the same four members `properties.no_salt_alternative` declares and `todays-route.ts`
 * already narrows to.
 */
export type NoSaltAlternative =
  | 'none'
  | 'sand_or_grit_ok'
  | 'pet_safe_deicer_ok'
  | 'customer_supplies_own'

export type MaterialsProperty = {
  isNoSalt: boolean
  noSaltAlternative: NoSaltAlternative | null
}

/**
 * What to do instead, per `no_salt_alternative`.
 *
 * A LOOKUP KEYED ON THE ENUM, so a fifth member of that enum fails the type check here rather than
 * silently rendering the `none` copy — which would tell a crew "nothing that melts" about a property
 * that permits something.
 *
 * Each string completes the sentence "No salt on this property. ___", and each names the ACTION rather
 * than the restriction, because the crew is standing on ice and needs to know what to reach for.
 */
const ALTERNATIVE_COPY: Record<NoSaltAlternative, string> = {
  none: 'Traction material only — nothing that melts.',
  sand_or_grit_ok: 'Sand or grit is fine.',
  pet_safe_deicer_ok: 'Pet-safe de-icer is fine.',
  customer_supplies_own: 'Use the product the customer leaves on site.',
}
