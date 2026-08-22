// HOW A CREW TELLS "THIS IS LIVE" FROM "THIS IS WHAT I FETCHED AT 6:12AM" (TURF-027).
//
// Pure, so the decision is unit-testable without a browser, a cache or a clock. The rendering is
// `CachedRouteNotice`; the judgement is here.
//
// WHY THIS IS AN ACCEPTANCE CRITERION AND NOT A NICETY. A stale route is dangerous in a specific
// way: if the office cancelled a visit or an account went suspended after the copy was taken, a
// crew reading it confidently may work a stop they must not work — the exact failure the service
// hold exists to prevent. The service worker is network-first so a reachable server always wins,
// which shrinks the window but cannot close it: a genuinely offline tablet has nothing but the old
// copy. So the copy has to say how old it is.
//
// HOW STALENESS IS DETECTED, and why it is not a flag from the service worker.
//
// The document records the instant the SERVER rendered it. A live load has a render time a second
// or two old; a document replayed from CacheStorage has whatever it had when it was stored. So the
// age of the render time is the whole signal, and it needs no cooperation from the worker — which
// matters, because the worker is the component most likely to be bypassed (a browser that never
// activated it, a hard reload, a device where the registration failed) and the label must be
// correct on those devices too. A flag would be absent exactly where it is most needed.
//
// The threshold is deliberately generous. A crew who leaves the screen open for four minutes on a
// working connection has NOT gone stale, and a notice that appears during normal use is a notice
// the crew learns to ignore — which would cost us the one time it matters.

/** Older than this and the copy is presented as a saved one, with its time. */
export const STALE_AFTER_MS = 5 * 60_000

/**
 * Hard-stale: old enough that acting on it without checking is a real risk. Roughly "this is from
 * an earlier part of the day, or from yesterday". Escalates the notice from informational to a
 * warning that names the consequence.
 */
export const RISKY_AFTER_MS = 45 * 60_000

export type RouteFreshness =
  /** Rendered just now. No notice at all — see below for why silence is correct here. */
  | { kind: 'live' }
  /** A saved copy, recent. States its time. */
  | { kind: 'saved'; ageMs: number }
  /** A saved copy old enough that the crew is told to confirm before working a stop. */
  | { kind: 'risky'; ageMs: number }

export type RouteFreshnessInput = {
  /** The instant the SERVER rendered this document, ISO with an offset. */
  renderedAtIso: string
  /** The device's clock now, in ms. */
  nowMs: number
}

export function routeFreshness({ renderedAtIso, nowMs }: RouteFreshnessInput): RouteFreshness {
  const renderedAtMs = Date.parse(renderedAtIso)

  // AN UNPARSEABLE TIMESTAMP IS TREATED AS RISKY, not as live. This is the one branch where the
  // safe default is the loud one: the alternative is a document of unknown age rendering with no
  // notice, which is the exact silence this whole module exists to remove.
  if (Number.isNaN(renderedAtMs)) return { kind: 'risky', ageMs: RISKY_AFTER_MS }

  // A NEGATIVE AGE IS 'LIVE', NOT AN ERROR. A tablet whose clock is a few minutes behind the
  // server produces a render time in its own future, and there is no honest way to call a document
  // stale for being too NEW. Crew tablets do drift; nothing about that is the crew's problem.
  const ageMs = Math.max(0, nowMs - renderedAtMs)

  if (ageMs >= RISKY_AFTER_MS) return { kind: 'risky', ageMs }
  if (ageMs >= STALE_AFTER_MS) return { kind: 'saved', ageMs }
  return { kind: 'live' }
}

/**
 * "6:12am". The time the copy was taken, not a relative age.
 *
 * ABSOLUTE, NOT "23 MINUTES AGO", and this is a field-UX decision rather than a formatting
 * preference: a crew reconciling what they see against what dispatch told them at the shop is
 * comparing CLOCK TIMES. "6:12am" answers "is this from before or after the 7am change" directly;
 * "23 minutes ago" makes them do arithmetic in a truck. The relative age is still available to a
 * caller through `ageMs` for the cases where duration is the point.
 */
export function formatFetchedAt(renderedAtIso: string): string | null {
  const renderedAtMs = Date.parse(renderedAtIso)
  if (Number.isNaN(renderedAtMs)) return null

  // Lowercased am/pm to match the rest of the field screen's time rendering, which is set at
  // arm's length in sun and does not want two capitals shouting on every timestamp.
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
    .format(new Date(renderedAtMs))
    .replace(/\s?([AP])M$/i, (_match, letter: string) => `${letter.toLowerCase()}m`)
}
