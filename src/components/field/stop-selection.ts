// WHICH STOP IS ON SCREEN, as pure arithmetic over the route.
//
// Statuses passed in are the DEVICE's view (server status overlaid with the outbox), so a stop
// finished in a dead zone already counts as finished here and the crew can move on without signal.

import type { VisitStatus } from "@/components/office/property-view-model";

/** The query parameter naming the stop. A visit id rather than a position: the office can reorder
 *  the route while a crew is reading a stop, and a position would then show a different address
 *  above the same Complete button. */
export const STOP_PARAM = "stop";

export function stopHref(visitId: string): string {
  return `/today?${STOP_PARAM}=${encodeURIComponent(visitId)}`;
}

export type SelectableStop = {
  visitId: string;
  sequence: number;
  status: VisitStatus;
};

export type StopSelection = {
  /** Null only when the day has no open stop and none was picked. */
  shownId: string | null;
  /** The stop whose clock is running, when it is not the one on screen. */
  otherInProgress: SelectableStop | null;
  /** Where the crew should be: the running stop, else the next open one. Null when already there. */
  goTo: SelectableStop | null;
};

export function selectStop(input: {
  stops: readonly SelectableStop[];
  /** From the address bar, so untrusted: yesterday's id, a typo, or nothing. */
  requestedId: string | null;
  defaultId: string | null;
}): StopSelection {
  const { stops, requestedId, defaultId } = input;
  const isOnRoute = stops.some((stop) => stop.visitId === requestedId);
  const shownId = isOnRoute ? requestedId : defaultId;

  // The stop on screen wins if two are somehow running, so its own Complete is never questioned.
  const running = stops.filter((stop) => stop.status === "in_progress");
  const isShownRunning = running.some((stop) => stop.visitId === shownId);
  const otherInProgress = isShownRunning ? null : (running[0] ?? null);

  const due =
    otherInProgress ??
    stops.find((stop) => stop.status === "scheduled") ??
    null;
  const goTo = isShownRunning || due?.visitId === shownId ? null : due;

  return { shownId, otherInProgress, goTo };
}
