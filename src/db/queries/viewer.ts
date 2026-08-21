import 'server-only'

import type { Role, VisitScope } from '@/lib/auth'

// WHO IS ASKING. Every query in this directory takes one of these, and none of them reads a
// session itself.
//
// A query that fetched its own session would make the caller's guard optional, and an optional
// guard is a missing guard (ADR-0002: a Server Action is a public endpoint). So authorization
// happens once, in the Action or Server Component, and the resolved answer is passed down.
//
// These are two types rather than one because the two questions are genuinely different, and
// collapsing them would weaken the stronger one:
//
//   `Viewer`       — "may this role read money?" A property record is scoped by its id, which
//                    the caller already has. Role is enough.
//
//   `ScopedViewer` — "WHICH visits may this caller read?" A crew's answer is a WHERE clause,
//                    not a rendering decision: `{ kind: 'assigned_today', assignedCrew,
//                    localDate }`. `kind: 'none'` yields [] rather than everything, so failing
//                    to resolve a crew's identity returns an empty route, never the whole
//                    route book.
//
// The scope's date wins over any date argument. Honouring a caller-supplied date for a crew
// would reopen exactly the hole `visitScopeFor` closes — a tablet asking for another day's work.
//
// Previously each query declared its own inline shape (`viewer: { role: Role }` in two files,
// `{ role: Role; scope: VisitScope }` in a third, and a fourth with an extra optional field).
// Four structurally-compatible literals meant a scoped query would silently accept an
// unscoped viewer at a call site that forgot the scope. Naming them makes that a type error.

/** A caller identified only by role. Enough for reads already narrowed by an id. */
export type Viewer = {
  role: Role
}

/** A caller whose readable rows depend on a resolved scope. Required for any visit read. */
export type ScopedViewer = Viewer & {
  scope: VisitScope
  /**
   * The crew label to show in the field header. Presentation only — it never narrows what is
   * readable, which is `scope`'s job alone. A caller cannot widen its own access by relabelling.
   */
  crewLabel?: string
}
