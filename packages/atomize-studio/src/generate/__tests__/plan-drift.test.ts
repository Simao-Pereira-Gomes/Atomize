import { describe, expect, it } from "vitest";
import type { GeneratePlanDrift } from "../live";
import { handMadeNotInPlan, planDriftView } from "../plan-drift";

const none: GeneratePlanDrift = { estimate: [], missing: [], notInPlan: [], otherTemplates: [] };
const design = { title: "Design", workItemId: "5001", url: "https://dev.azure.com/x/_workitems/edit/5001" };

describe("planDriftView", () => {
  it("shows each differing Task's current estimate next to today's planned one", () => {
    const view = planDriftView({ ...none, estimateUnit: "hours", estimate: [{ ...design, current: 3, planned: 8 }, { title: "Build", workItemId: "5002", planned: 1 }] });
    expect(view.groups).toEqual([
      { heading: "Estimates", items: [{ text: "Design: 3 hours now, 8 hours planned", task: design }, { text: "Build: none now, 1 hours planned", task: { title: "Build", workItemId: "5002" } }] },
    ]);
  });

  it("names the Revisions the Tasks came from and the current one", () => {
    expect(planDriftView({ ...none, revision: { current: "3", recorded: ["2", null] } }).groups).toEqual([
      { heading: "Revision", items: [{ text: "Tasks from 2, an unrecorded Revision; the Template is at 3" }] },
    ]);
  });

  it("lists missing Tasks and offers Resume for them", () => {
    const view = planDriftView({ ...none, missing: [{ title: "Review" }] });
    expect(view.groups).toEqual([{ heading: "Missing", items: [{ text: "Review" }] }]);
    expect(view.canResume).toBe(true);
  });

  it("lists Atomize-created Tasks the plan no longer has, without offering Resume", () => {
    const view = planDriftView({ ...none, notInPlan: [design] });
    expect(view.groups).toEqual([{ heading: "Not in plan", items: [{ text: "Design", task: design }] }]);
    expect(view.canResume).toBe(false);
  });

  it("says which other Template made Tasks that are not compared", () => {
    expect(planDriftView({ ...none, otherTemplates: ["template:bugfix"] }).notes).toEqual(["Made by template:bugfix (not compared)"]);
  });

  it("says why nothing was compared when the Parent Estimate could not be resolved", () => {
    const view = planDriftView({ ...none, unresolvedEstimate: { action: "skip", reason: "No Parent Estimate" } });
    expect(view.notes).toEqual(["No Parent Estimate; Tasks not compared"]);
    expect(view.upToDate).toBe(false);
  });

  it("says only the estimates were not compared when they are left blank", () => {
    expect(planDriftView({ ...none, unresolvedEstimate: { action: "blank", reason: "No Parent Estimate" } }).notes).toEqual(["No Parent Estimate; estimates not compared"]);
  });

  it("is up to date when nothing differs", () => {
    expect(planDriftView(none)).toEqual({ upToDate: true, canResume: false, groups: [], notes: [] });
  });
});

describe("handMadeNotInPlan", () => {
  it("leaves out of a Resume's list the children Plan Drift already reports", () => {
    const spike = { title: "Spike", workItemId: "9" };
    expect(handMadeNotInPlan({ existing: [], notInPlan: [design, spike], complete: false }, { ...none, notInPlan: [design] })).toEqual([spike]);
    expect(handMadeNotInPlan({ existing: [], notInPlan: [spike], complete: false }, undefined)).toEqual([spike]);
  });
});
