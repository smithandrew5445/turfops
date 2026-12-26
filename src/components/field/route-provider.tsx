"use client";

// 'use client' JUSTIFIED: switching stops has to work with the radio off. A navigation to
// `/today?stop=…` would fetch from the server, so instead the page carries every stop and the
// browser picks one. The address bar still names the stop, which keeps Back and reload working.

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import type { RouteStop } from "./field-view-model";
import {
  selectStop,
  STOP_PARAM,
  stopHref,
  type StopSelection,
} from "./stop-selection";
import { useVisitProgress } from "./use-visit-progress";

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

function requestedStop(): string | null {
  return new URLSearchParams(window.location.search).get(STOP_PARAM);
}

export function openStop(visitId: string): void {
  window.history.pushState(null, "", stopHref(visitId));
  for (const notify of listeners) notify();
}

type RouteContextValue = StopSelection & { stops: readonly RouteStop[] };

const RouteContext = createContext<RouteContextValue | null>(null);

export function RouteProvider({
  stops,
  currentVisitId,
  children,
}: {
  stops: readonly RouteStop[];
  currentVisitId: string | null;
  children: React.ReactNode;
}) {
  // Null on the server, and deliberately not read from the request: the service worker keeps one
  // copy of `/today` and replays it for every stop, so the HTML must not depend on the query.
  const requestedId = useSyncExternalStore(
    subscribe,
    requestedStop,
    () => null,
  );
  const { isReady, progressFor } = useVisitProgress();

  const selection = selectStop({
    stops: stops.map((stop) => ({
      visitId: stop.visitId,
      sequence: stop.sequence,
      status: isReady
        ? progressFor(stop.visitId, stop.status).status
        : stop.status,
    })),
    requestedId,
    defaultId: currentVisitId,
  });
  const { shownId } = selection;

  // Once the picked stop IS the current one, stop pinning it, so finishing it moves the crew on to
  // the next stop exactly as it does when they never opened the route.
  useEffect(() => {
    if (requestedId === null || requestedId !== currentVisitId) return;
    window.history.replaceState(null, "", "/today");
    for (const notify of listeners) notify();
  }, [requestedId, currentVisitId]);

  // A different stop starts at its address and its notes, not at the scroll position of the last one.
  const previousId = useRef(shownId);
  useEffect(() => {
    if (previousId.current === shownId) return;
    previousId.current = shownId;
    window.scrollTo(0, 0);
    document
      .getElementById("current-job-heading")
      ?.focus({ preventScroll: true });
  }, [shownId]);

  return (
    <RouteContext value={{ ...selection, stops }}>{children}</RouteContext>
  );
}

export function useRoute(): RouteContextValue {
  const value = useContext(RouteContext);
  if (value === null)
    throw new Error("useRoute must be used inside a RouteProvider.");
  return value;
}

/** Renders the entry for the stop on screen. The others stay unmounted, so nothing a crew taps can
 *  reach a stop they are not looking at. */
export function StopSlot({
  byVisitId,
  fallback = null,
}: {
  byVisitId: Readonly<Record<string, React.ReactNode>>;
  fallback?: React.ReactNode;
}) {
  const { shownId } = useRoute();
  const shown = shownId === null ? undefined : byVisitId[shownId];
  return <div key={shownId ?? "none"}>{shown ?? fallback}</div>;
}

export function StopCounter({ total }: { total: number }) {
  const { stops, shownId } = useRoute();
  const shown = stops.find((stop) => stop.visitId === shownId);
  return (
    <span className="tabular">
      Stop {shown?.sequence ?? total} of {total}
    </span>
  );
}

/** The inputs for finishing a stop, gone once the stop is finished on this device or the server. */
export function WhileStopIsOpen({
  visitId,
  children,
}: {
  visitId: string;
  children: React.ReactNode;
}) {
  const { stops } = useRoute();
  const { isReady, progressFor } = useVisitProgress();
  const serverStatus = stops.find((stop) => stop.visitId === visitId)?.status;
  if (serverStatus === undefined) return null;
  const status = isReady
    ? progressFor(visitId, serverStatus).status
    : serverStatus;
  return status === "scheduled" || status === "in_progress" ? children : null;
}

/** Says, above an open stop, that the crew is somewhere other than the stop they should be on. A
 *  finished stop says it in the action bar instead, where the next tap is. */
export function LookingAheadNotice() {
  const { goTo, otherInProgress } = useRoute();
  if (goTo === null) return null;
  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border-2 border-ink bg-surface px-4 py-2"
    >
      <p className="text-base font-semibold text-ink">
        {otherInProgress
          ? `Just looking. You’re still working stop ${goTo.sequence}.`
          : `Out of order. Stop ${goTo.sequence} is next.`}
      </p>
      <GoToStopButton />
    </div>
  );
}

export function GoToStopButton({ isPrimary = false }: { isPrimary?: boolean }) {
  const { goTo, otherInProgress } = useRoute();
  if (goTo === null) return null;
  return (
    <Button
      variant={isPrimary ? "accent" : "surface"}
      size={isPrimary ? "field-lg" : "field"}
      block={isPrimary}
      className={
        isPrimary
          ? "flex-1 text-lg"
          : "border-2 border-hairline-strong text-base"
      }
      onClick={() => openStop(goTo.visitId)}
    >
      {otherInProgress ? "Back" : "Go"} to stop {goTo.sequence}
    </Button>
  );
}
