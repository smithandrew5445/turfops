'use client'

// THE UNSENT DRAFT for one stop: which note presets are tapped, and which scope items are ticked
// (TURF-013).
//
// WHY THIS IS NOT THE OUTBOX, and the distinction is the whole design. The outbox holds WRITE
// INTENTS — a tap that says "this happened, send it". A tapped preset is not that: there is nothing
// to send until the crew closes the stop out, because the note travels as `crewNote` on the
// `completeVisit` payload. Queueing it separately would need a fourth action the sender cannot
// dispatch (see buildCrewNote in visit-progress.ts).
//
// WHY IT IS STILL PERSISTED. Before this file the preset and checklist state lived in `useState` in
// two separate components, so it evaporated on reload exactly like the completion state did — a
// crew who tapped "Irrigation head broken" at the address and then reloaded to clear a stuck map
// lost the note silently. The loss is smaller than a lost completion (a re-tap recovers it) but it
// is the same class of bug, and TURF-013 exists to stop it. `localStorage` rather than IndexedDB
// because a draft is a handful of ids, synchronous access keeps the tap under the 100ms budget, and
// a second async store racing the outbox is complexity with no payoff.
//
// KEYED BY VISIT ID. Two stops' notes must not merge, and yesterday's draft must not resurface on
// a stop the office rescheduled — so the key is the visit, and the entry is cleared the moment the
// completion is durable.
//
// AN EXTERNAL STORE, NOT `useState` + an effect. localStorage IS an external system, so
// `useSyncExternalStore` is the hook that fits: it gives a `getServerSnapshot` for SSR (an empty
// draft — the server cannot know what is on a device, and guessing is a hydration mismatch), it
// cannot tear during a concurrent render, and it avoids the read-in-an-effect cascade that
// setting state from an effect causes. It is also the same shape `src/offline/use-outbox.ts` uses
// for the outbox, so there is one persistence pattern on this screen rather than two.

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'

import { accumulationAfterTap, parseAccumulation } from './accumulation'
import { parseCrewSize } from './crew-size'
import { parseWhoWasHere } from './who-was-here'
import { materialsAfterPresetTap } from './materials'

export type VisitDraft = {
  /** Ids of the tapped note presets. */
  presetIds: readonly string[]
  /** Ids of the ticked scope items. */
  doneScopeIds: readonly string[]
  /**
   * How many people were on this stop (TURF-020).
   *
   * NULL MEANS "THE CREW HAS NOT TOUCHED THE STEPPER", not "one person". The distinction matters
   * because the stepper's starting value is resolved on the SERVER from the day's earlier stops
   * (see ./crew-size.ts), and a draft that stored a default would freeze that resolution at the
   * moment the component first rendered — so a crew who completed stop 1 as three people would
   * still see the stale default on stop 2 if it had been written eagerly.
   */
  crewSize: number | null
  /**
   * WHICH PRODUCT WAS SPREAD — a `MATERIAL_PRESETS` id, or null for "not chosen" (TURF-028 capture).
   *
   * A SINGLE ID, NOT A LIST, unlike `presetIds`. A note preset is additive — a stop can have an
   * irrigation problem AND debris hauled — but a stop spreads one product. Allowing a list would let
   * "Bulk salt" and "Nothing spread" be selected together, which is a contradiction the office would
   * have to interpret.
   */
  materialsPresetId: string | null
  /**
   * HOW MUCH, as the crew's own words: "~350 lb", "2 bags", "half a hopper".
   *
   * FREE TEXT AND DELIBERATELY NOT A NUMBER. Nobody runs a scale on a spreader, so a numeric field
   * either forces false precision or goes unfilled — see `materials.ts` for the full argument. Null
   * means untouched; the composed value that reaches the database is null too, never ''.
   */
  materialsQuantity: string | null
  /**
   * WHY SOMETHING THAT MELTS WENT DOWN ON A NO-SALT PROPERTY (TURF-028 (d)).
   *
   * A BUSINESS FACT, never a consent — see `visits.no_salt_exception_reason`. Null on essentially
   * every stop: it is only ever asked for on the rare property-plus-product combination, which is
   * what keeps it from becoming muscle memory.
   */
  noSaltReason: string | null
  /**
   * INCHES CLEARED ON THIS PASS, as an `ACCUMULATION_PRESETS` value (TURF-014). Snow only, and only
   * ever set by the snow control. Null means untouched, which is never sent as 0.
   */
  accumulationInches: string | null
  /** Who was at the stop. Null means untouched and '' means cleared: see `resolveWhoWasHere`. */
  whoWasHere: string | null
}

const EMPTY_DRAFT: VisitDraft = {
  presetIds: [],
  doneScopeIds: [],
  crewSize: null,
  materialsPresetId: null,
  materialsQuantity: null,
  noSaltReason: null,
  accumulationInches: null,
  whoWasHere: null,
}

function storageKey(visitId: string): string {
  return `turfops.visit-draft.${visitId}`
}

// ---------------------------------------------------------------------------
// The store. One per visit id, module-level, so two components reading the same stop share a
// snapshot rather than each parsing localStorage on every render.
// ---------------------------------------------------------------------------

type DraftStore = {
  subscribe(listener: () => void): () => void
  snapshot(): VisitDraft
  update(next: (current: VisitDraft) => VisitDraft): void
  clear(): void
}

const stores = new Map<string, DraftStore>()

function parseDraft(raw: string | null): VisitDraft | null {
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const {
      presetIds,
      doneScopeIds,
      crewSize,
      materialsPresetId,
      materialsQuantity,
      noSaltReason,
      accumulationInches,
      whoWasHere,
    } = parsed as Partial<VisitDraft>
    return {
      // Filtered to strings rather than trusted: this value survives an app version change, and a
      // shape written by older code must degrade to an empty draft, never crash the crew screen.
      presetIds: Array.isArray(presetIds) ? presetIds.filter((id) => typeof id === 'string') : [],
      doneScopeIds: Array.isArray(doneScopeIds)
        ? doneScopeIds.filter((id) => typeof id === 'string')
        : [],
      // Same argument as the two above, and it matters more here because this one is a NUMBER that
      // reaches a check constraint: a draft written by an older version, or hand-edited on a shared
      // tablet, must degrade to "not set" rather than to a value the database will reject.
      crewSize: parseCrewSize(crewSize),
      // Same degradation rule as the three above, and it matters here because both values reach a
      // text column with a length limit: a draft written by an older version must become "not set"
      // rather than a shape that throws on the crew screen. The preset id is NOT validated against
      // `MATERIAL_PRESETS` here — `composeMaterials` already ignores an unknown id, so validating in
      // two places would let them disagree about what a stale draft means.
      materialsPresetId: typeof materialsPresetId === 'string' ? materialsPresetId : null,
      materialsQuantity: typeof materialsQuantity === 'string' ? materialsQuantity : null,
      noSaltReason: typeof noSaltReason === 'string' ? noSaltReason : null,
      accumulationInches: parseAccumulation(accumulationInches),
      whoWasHere: parseWhoWasHere(whoWasHere),
    }
  } catch {
    return null
  }
}

function createDraftStore(visitId: string, initial: VisitDraft): DraftStore {
  const listeners = new Set<() => void>()

  // Read ONCE, at store creation, and cached. `getSnapshot` must return a referentially stable
  // value for an unchanged store or React re-renders forever — parsing JSON on every call returns
  // a fresh object each time and does exactly that.
  let current: VisitDraft = initial
  try {
    current = parseDraft(window.localStorage.getItem(storageKey(visitId))) ?? initial
  } catch {
    // A private-browsing tablet throws on localStorage. The draft is then in-memory only, which is
    // a real loss on reload — but a Complete button that throws on tap is a worse one.
  }

  function persist(): void {
    try {
      window.localStorage.setItem(storageKey(visitId), JSON.stringify(current))
    } catch {
      // See above: in-memory is a degraded mode, not a failure to surface to a crew.
    }
  }

  function publish(): void {
    for (const listener of listeners) listener()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => current,
    update(next) {
      current = next(current)
      persist()
      publish()
    },
    clear() {
      current = EMPTY_DRAFT
      try {
        window.localStorage.removeItem(storageKey(visitId))
      } catch {
        // Nothing to tell the crew: the write it belonged to is already durable in the outbox.
      }
      publish()
    },
  }
}

function storeFor(visitId: string, initial: VisitDraft): DraftStore {
  let store = stores.get(visitId)
  if (store === undefined) {
    store = createDraftStore(visitId, initial)
    stores.set(visitId, store)
  }
  return store
}

/** Test seam. Nothing in the app calls this; it lets a test start from a clean module state. */
export function resetVisitDraftsForTesting(): void {
  stores.clear()
}

// ---------------------------------------------------------------------------
// The React seam
// ---------------------------------------------------------------------------

type VisitDraftContextValue = {
  draft: VisitDraft
  togglePreset(id: string): void
  toggleScope(id: string): void
  /** Set the headcount for this stop. The stepper already clamps to the bounds; this stores it. */
  setCrewSize(size: number): void
  /**
   * Choose the product spread, or clear it by re-tapping the same one.
   *
   * TOGGLE RATHER THAN SET, so a mis-tap is undone by tapping the same button again — there is no
   * separate clear control, which on a 2-up grid of gloved targets would be a seventh thing to hit.
   */
  toggleMaterialsPreset(id: string): void
  /** Store the typed quantity. Not debounced: localStorage is synchronous and a draft is small. */
  setMaterialsQuantity(quantity: string): void
  /** Store the reason a melting product went down on a property that refused it. */
  setNoSaltReason(reason: string): void
  /** Choose this pass's accumulation tier, or clear it by re-tapping the same one (TURF-014). */
  toggleAccumulation(value: string): void
  /** Store who was at the stop. An emptied box is kept as '', unlike the other text fields. */
  setWhoWasHere(names: string): void
  clear(): void
}

const VisitDraftContext = createContext<VisitDraftContextValue | null>(null)

function toggle(list: readonly string[], id: string): readonly string[] {
  return list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]
}

/**
 * Wraps the stop's controls and the action bar so all three read one draft.
 *
 * `initialDoneScopeIds` comes from the server (`ScopeItem.isDone`), and a persisted draft WINS over
 * it — the crew's own local ticks are newer than the render they are looking at.
 */
export function VisitDraftProvider({
  visitId,
  initialDoneScopeIds,
  children,
}: {
  visitId: string
  initialDoneScopeIds: readonly string[]
  children: React.ReactNode
}) {
  const initial = useMemo<VisitDraft>(
    // `crewSize: null` — NOT the server-resolved starting count, deliberately. Null means "the crew
    // has not touched the stepper", so the stepper falls through to whatever the server resolved on
    // THIS render. Seeding it here would pin the count to the first render of the first stop and
    // then never move, which is the stale-default bug the null is there to avoid.
    () => ({
      presetIds: [],
      doneScopeIds: initialDoneScopeIds,
      crewSize: null,
      // Both null — BLANK IS THE RIGHT DEFAULT, and this is a decision rather than an omission.
      // `green-thumb` suggested pre-filling with the last thing the crew entered; `field-scout` ruled
      // against it and is right: a crew on 14 snow stops spreads 200 lb at the commercial lot and
      // 50 lb at the townhouse, so pre-filling produces fourteen identical false records that get
      // rubber-stamped. Blank forces a decision per stop, and the presets are what make that cheap.
      materialsPresetId: null,
      materialsQuantity: null,
      noSaltReason: null,
      accumulationInches: null,
      whoWasHere: null,
    }),
    [initialDoneScopeIds],
  )

  const subscribe = useCallback(
    (listener: () => void) => storeFor(visitId, initial).subscribe(listener),
    [visitId, initial],
  )
  const getSnapshot = useCallback(() => storeFor(visitId, initial).snapshot(), [visitId, initial])
  // The SERVER snapshot is the server's own scope state with no presets. It cannot be the persisted
  // draft — the server has no access to a device's localStorage — and guessing would be a hydration
  // mismatch on the controls the crew is about to tap.
  const getServerSnapshot = useCallback(() => initial, [initial])

  const draft = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  const value = useMemo<VisitDraftContextValue>(
    () => ({
      draft,
      togglePreset: (id) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          presetIds: toggle(current.presetIds, id),
        })),
      toggleScope: (id) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          doneScopeIds: toggle(current.doneScopeIds, id),
        })),
      setCrewSize: (size) =>
        storeFor(visitId, initial).update((current) => ({
          // Through `parseCrewSize` even though the stepper clamps: this is the only writer, so the
          // invariant "a stored crew size is always one the database accepts" is enforced where it
          // can actually be relied on rather than at one caller's discretion.
          ...current,
          crewSize: parseCrewSize(size) ?? current.crewSize,
        })),
      toggleMaterialsPreset: (id) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          // THE RULE LIVES IN `materials.ts` rather than inline, so it is testable without a provider
          // tree or localStorage — and so the store cannot drift from what the tests assert. It covers
          // both halves: re-tapping clears the product, and ANY product change clears the reason.
          //
          // The reason must not outlive the product it explains. A crew who taps "Bulk salt" on a
          // no-salt property, types "sheet ice", then corrects to "Sand or grit" would otherwise ship a
          // compliant record carrying an explanation for something that did not happen. Cleared in the
          // STORE and not in a component effect, because the textarea has already unmounted by then —
          // only the state transition sees every case.
          ...materialsAfterPresetTap(current, id),
        })),
      setMaterialsQuantity: (quantity) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          // '' stored as null, so an emptied field is indistinguishable from an untouched one — both
          // mean "no quantity recorded", and `composeMaterials` treats them identically.
          materialsQuantity: quantity.trim() === '' ? null : quantity,
        })),
      setNoSaltReason: (reason) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          noSaltReason: reason.trim() === '' ? null : reason,
        })),
      toggleAccumulation: (value) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          accumulationInches: accumulationAfterTap(current.accumulationInches, value),
        })),
      setWhoWasHere: (names) =>
        storeFor(visitId, initial).update((current) => ({
          ...current,
          whoWasHere: parseWhoWasHere(names),
        })),
      clear: () => storeFor(visitId, initial).clear(),
    }),
    [draft, visitId, initial],
  )

  return <VisitDraftContext.Provider value={value}>{children}</VisitDraftContext.Provider>
}

/**
 * Throws when used outside the provider, deliberately.
 *
 * A silent fallback to an empty draft would mean a crew tapping presets that reach nothing — the
 * inert-control failure this ticket is closing. A missing provider is a wiring bug and it should
 * fail loudly in development rather than quietly in a truck.
 */
export function useVisitDraft(): VisitDraftContextValue {
  const value = useContext(VisitDraftContext)
  if (value === null) {
    throw new Error('useVisitDraft must be used inside a VisitDraftProvider.')
  }
  return value
}
