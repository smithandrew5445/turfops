import { describe, expect, it } from "vitest";
import type { VisitStatus } from "@/components/office/property-view-model";
import { selectStop, stopHref } from "./stop-selection";

function stops(...statuses: VisitStatus[]) {
  return statuses.map((status, i) => ({
    visitId: `v${i + 1}`,
    sequence: i + 1,
    status,
  }));
}

describe("the stop on screen", () => {
  const day = stops("complete", "in_progress", "scheduled", "scheduled");

  it("is the current stop when nothing was picked", () => {
    const view = selectStop({ stops: day, requestedId: null, defaultId: "v2" });
    expect(view).toEqual({ shownId: "v2", otherInProgress: null, goTo: null });
  });

  it("is the picked stop, with the running one offered as the way back", () => {
    const view = selectStop({ stops: day, requestedId: "v4", defaultId: "v2" });
    expect(view.shownId).toBe("v4");
    expect(view.otherInProgress?.visitId).toBe("v2");
    expect(view.goTo?.visitId).toBe("v2");
  });

  it.each(["nope", "", "3", "../board"])(
    "falls back to the current stop for %j",
    (requestedId) => {
      expect(
        selectStop({ stops: day, requestedId, defaultId: "v2" }).shownId,
      ).toBe("v2");
    },
  );

  it("opens a finished stop on a finished day, with nowhere left to go", () => {
    const done = stops("complete", "skipped");
    expect(
      selectStop({ stops: done, requestedId: "v1", defaultId: null }),
    ).toEqual({
      shownId: "v1",
      otherInProgress: null,
      goTo: null,
    });
    expect(
      selectStop({ stops: done, requestedId: null, defaultId: null }).shownId,
    ).toBeNull();
  });
});

describe("starting out of order", () => {
  it("is not in conflict when no stop is running, but the next one is still offered", () => {
    const view = selectStop({
      stops: stops("complete", "scheduled", "scheduled"),
      requestedId: "v3",
      defaultId: "v2",
    });
    expect(view.otherInProgress).toBeNull();
    expect(view.goTo?.visitId).toBe("v2");
  });

  it("moves on from a stop finished on the device before the server knows", () => {
    const view = selectStop({
      stops: stops("complete", "complete", "scheduled"),
      requestedId: null,
      defaultId: "v2",
    });
    expect(view.shownId).toBe("v2");
    expect(view.otherInProgress).toBeNull();
    expect(view.goTo?.visitId).toBe("v3");
  });

  it("never blocks a running stop because a second one is running", () => {
    const view = selectStop({
      stops: stops("in_progress", "in_progress"),
      requestedId: "v2",
      defaultId: "v1",
    });
    expect(view.otherInProgress).toBeNull();
    expect(view.goTo).toBeNull();
  });
});

it("links to a visit, not to a position the office can reorder", () => {
  expect(stopHref("abc")).toBe("/today?stop=abc");
});
