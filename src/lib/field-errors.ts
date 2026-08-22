import type { z } from 'zod'

// ONE ZOD-ERROR TRANSLATION, for every action file.
//
// This was deliberately duplicated in visits.schema.ts and equipment.schema.ts, with a comment
// naming its own exit condition: "if a third action file needs it, that is the moment to lift it into
// src/lib". properties.schema.ts became the third (TURF-002/TURF-010), so this is that moment rather
// than a speculative abstraction.
//
// It lives in `src/lib` and not `src/actions` because it depends on nothing but Zod — no session, no
// database, no framework. A shared helper that imported from an action file would make every action
// file a dependency of every other.

/**
 * A Zod error into our `AppError.fields` shape, so `palette` can render each message inline against
 * its input (ADR-0003 §1).
 *
 * The path is joined with '.' so a nested field is addressable. FIRST MESSAGE PER FIELD WINS:
 * showing a user three reasons one input is wrong is noise. A whole-payload failure — one with no
 * path, such as a cross-field refinement — is filed under `_form`, which is the key every form
 * renders in its shared error region.
 */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_form'
    if (!Object.hasOwn(fields, key)) fields[key] = issue.message
  }
  return fields
}
