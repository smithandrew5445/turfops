// IS THIS DEPLOYMENT THE PUBLIC DEMO?
//
// Read by the banner that tells a visitor their writes are temporary (TURF-036). Deliberately the
// ONLY thing this flag controls: it does not gate a permission, a query, or a write path.
//
// THAT RESTRAINT IS THE DESIGN, not laziness. A flag that switches authorization behaviour has to
// be correct on both settings, which means every write path grows a second code path that only
// runs on one deployment and is therefore the path nobody tests. TURF-036 is answered by making
// visitor writes NOT LAST (src/db/destructive/demo-reset.ts), which is a scheduled job outside the
// request path entirely — so the demo and the owner's deployment run byte-identical write logic.
// A misconfigured flag here can only mislabel a banner; it can never grant or deny a write.
//
// `NEXT_PUBLIC_`, so the banner can render in a client boundary if it ever needs to. Safe by
// construction: the value is the single bit "this is the demo", which is already obvious to anyone
// looking at the URL, and no secret is adjacent to it.

//
// ONE EXCEPTION, SINCE TURF-092: connecting QuickBooks is refused on the demo. The nightly reset does not
// answer that one, because somebody's real customers would be on a public page until it ran. The check
// only ever refuses, and is tested both ways.

export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === 'true'
}
