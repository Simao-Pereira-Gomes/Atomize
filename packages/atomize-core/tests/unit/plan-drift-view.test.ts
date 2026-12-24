import { describe, expect, test } from "bun:test";
import type { PlanDrift } from "@sppg2001/atomize-core/core/plan-drift";
import { planDriftCountLine, planDriftView, resumeTasksNotInPlan } from "@sppg2001/atomize-core/core/plan-drift-view";

const none: PlanDrift = { estimate: [], missing: [], notInPlan: [], otherTemplates: [] };
const design = { title: "Design", workItemId: "5001", url: "https://dev.azure.com/x/_workitems/edit/5001" };
const amount = (value: number, unit?: string) => (unit ? `${value} ${unit}` : String(value));
const view = (drift: PlanDrift) => planDriftView(drift, amount);

describe("planDriftView", () => {
  test("shows each differing Task's current estimate next to today's planned one", () => {
    const build = { title: "Build", workItemId: "5002" };
    expect(view({ ...none, estimateUnit: "hours", estimate: [{ ...design, current: 3, planned: 8 }, { ...build, planned: 1 }] }).groups).toEqual([
      {
        heading: "Estimates",
        items: [
          { title: "Design", task: design, detail: "3 hours now, 8 hours planned" },
          { title: "Build", task: build, detail: "none now, 1 hours planned" },
        ],
      },
    ]);
  });

  test("names the Revisions the Tasks came from and the current one", () => {
    expect(view({ ...none, revision: { current: "3", recorded: ["2", null] } }).groups).toEqual([
      { heading: "Revision", items: [{ title: "Tasks from 2, an unrecorded Revision; the Template is at 3" }] },
    ]);
  });

  test("lists missing Tasks and offers Resume for them", () => {
    const shown = view({ ...none, missing: [{ title: "Review" }] });
    expect(shown.groups).toEqual([{ heading: "Missing", items: [{ title: "Review" }] }]);
    expect(shown.canResume).toBe(true);
  });

  test("lists Atomize-created Tasks the plan no longer has, without offering Resume", () => {
    const shown = view({ ...none, notInPlan: [design] });
    expect(shown.groups).toEqual([{ heading: "Not in plan", items: [{ title: "Design", task: design }] }]);
    expect(shown.canResume).toBe(false);
  });

  test("says which other Template made Tasks that are not compared", () => {
    expect(view({ ...none, otherTemplates: ["template:bugfix"] }).notes).toEqual(["Made by template:bugfix (not compared)"]);
  });

  test("says what was not compared when the Parent Estimate could not be resolved", () => {
    const skipped = view({ ...none, unresolvedEstimate: { action: "skip", reason: "No Parent Estimate" } });
    expect(skipped.notes).toEqual(["No Parent Estimate; Tasks not compared"]);
    expect(skipped.upToDate).toBe(false);
    expect(view({ ...none, unresolvedEstimate: { action: "blank", reason: "No Parent Estimate" } }).notes).toEqual([
      "No Parent Estimate; estimates not compared",
    ]);
  });

  test("is up to date when nothing differs", () => {
    expect(view(none)).toEqual({ upToDate: true, canResume: false, groups: [], notes: [] });
  });
});

test("the count line agrees in number", () => {
  expect(planDriftCountLine(1)).toBe("1 Parent Work Item has Plan Drift");
  expect(planDriftCountLine(2)).toBe("2 Parent Work Items have Plan Drift");
});

describe("resumeTasksNotInPlan", () => {
  const spike = { title: "Spike", workItemId: "9" };
  const other = { title: "Old", workItemId: "10" };
  const resume = { notInPlan: [design, spike, other] };

  test("leaves out the children Plan Drift already covers, other Templates' included", () => {
    expect(resumeTasksNotInPlan(resume, { ...none, notInPlan: [design], coveredNotInPlan: ["5001", "10"] })).toEqual([spike]);
  });

  test("keeps every child when there is no Plan Drift", () => {
    expect(resumeTasksNotInPlan(resume, undefined)).toEqual([design, spike, other]);
    expect(resumeTasksNotInPlan(undefined, undefined)).toEqual([]);
  });
});
