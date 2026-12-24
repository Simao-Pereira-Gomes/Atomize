import { describe, expect, it } from "vitest";
import { parseGenerateParents, parseGenerateProgressEvent, parseGenerateReport } from "../live";

describe("parseGenerateParents", () => {
  it("parses well-formed WorkItems, keeping optional fields", () => {
    const value = { parents: [{ id: "1031", title: "Add OAuth login", url: "https://dev.azure.com/x/_workitems/edit/1031", type: "User Story", state: "Active", areaPath: "Contoso\\Web" }] };
    expect(parseGenerateParents(value)).toEqual([{ id: "1031", title: "Add OAuth login", url: "https://dev.azure.com/x/_workitems/edit/1031", type: "User Story", state: "Active", areaPath: "Contoso\\Web" }]);
  });

  it("drops malformed entries missing id or title rather than throwing", () => {
    const value = { parents: [{ id: "1031", title: "Add OAuth login" }, { title: "no id" }, { id: "1032" }] };
    expect(parseGenerateParents(value)).toEqual([{ id: "1031", title: "Add OAuth login" }]);
  });

  it("keeps how many Tasks each Parent Work Item has, so Parent Work Items to finish can be told apart", () => {
    const value = { parents: [{ id: "1031", title: "Add OAuth login", childCount: 2 }, { id: "1032", title: "Logout" }] };
    expect(parseGenerateParents(value).map((parent) => parent.taskCount)).toEqual([2, undefined]);
  });

  it("rejects a response with no Parent Work Items array", () => {
    expect(() => parseGenerateParents({})).toThrow("unexpected response");
  });
});

describe("parseGenerateReport", () => {
  it("parses a well-formed report, deriving counts when omitted", () => {
    const value = {
      report: {
        results: [
          { parent: { id: "1031", title: "Add OAuth login" }, tasksCreated: [{ id: "5001", title: "Design" }], success: true },
          { parent: { id: "1044", title: "Rework the digest job" }, tasksCreated: [], success: false, error: "TF401320: rule violation" },
        ],
      },
    };
    expect(parseGenerateReport(value)).toEqual({
      parentsProcessed: 2,
      parentsSuccess: 1,
      parentsFailed: 1,
      tasksCreated: 1,
      tasksPlanned: 0,
      results: [
        { parent: { id: "1031", title: "Add OAuth login" }, tasksCreated: [{ id: "5001", title: "Design" }], tasksPlanned: [], success: true, error: undefined, estimateUnit: undefined },
        { parent: { id: "1044", title: "Rework the digest job" }, tasksCreated: [], tasksPlanned: [], success: false, error: "TF401320: rule violation", estimateUnit: undefined },
      ],
      partlyCreated: [],
      skippedPlanDrift: [],
    });
  });

  it("prefers explicit counts over derived ones when both are present", () => {
    const value = { report: { parentsProcessed: 9, parentsSuccess: 8, parentsFailed: 1, tasksCreated: 40, results: [] } };
    expect(parseGenerateReport(value)).toMatchObject({ parentsProcessed: 9, parentsSuccess: 8, parentsFailed: 1, tasksCreated: 40 });
  });

  it("reads a dry run's planned Tasks, which it reports as calculated rather than created", () => {
    const value = {
      report: {
        parentsProcessed: 1, parentsSuccess: 1, parentsFailed: 0, tasksCreated: 0, tasksCalculated: 2,
        results: [{
          parent: { id: "1031", title: "Add OAuth login" },
          tasksCalculated: [{ title: "Design", estimation: 2 }, { title: "Review" }],
          tasksCreated: [],
          success: true,
          estimateUnit: "hours",
        }],
      },
    };
    const report = parseGenerateReport(value);
    expect(report.tasksCreated).toBe(0);
    expect(report.tasksPlanned).toBe(2);
    expect(report.results[0]).toMatchObject({ tasksPlanned: [{ title: "Design", estimation: 2 }, { title: "Review", estimation: undefined }], estimateUnit: "hours" });
  });

  it("derives the planned total from the Parent Work Items when the report omits it", () => {
    const value = { report: { results: [{ parent: { id: "1", title: "A" }, tasksCalculated: [{ title: "Design" }, { title: "Build" }], tasksCreated: [], success: true }] } };
    expect(parseGenerateReport(value).tasksPlanned).toBe(2);
  });

  it("reads why a run stopped, and the Parent Work Items it never started", () => {
    const value = { report: { results: [], stopped: { reason: "cancelled", message: "The run was cancelled.", parentsNotStarted: ["3", "4"] } } };
    expect(parseGenerateReport(value).stopped).toEqual({ reason: "cancelled", message: "The run was cancelled.", parentsNotStarted: ["3", "4"] });
  });

  it("keeps a Resume's differing-Template warnings, and has none otherwise", () => {
    expect(parseGenerateReport({ report: { results: [], templateWarnings: ["7: differs", 3] } }).templateWarnings).toEqual(["7: differs"]);
    expect(parseGenerateReport({ report: { results: [] } }).templateWarnings).toBeUndefined();
  });

  it("keeps the Generation Run's id, and has none for a dry run", () => {
    expect(parseGenerateReport({ report: { results: [], runId: "7f3a9c1e" } }).runId).toBe("7f3a9c1e");
    expect(parseGenerateReport({ report: { results: [] } }).runId).toBeUndefined();
  });

  it("has no stopped entry for a run that finished", () => {
    expect(parseGenerateReport({ report: { results: [] } }).stopped).toBeUndefined();
  });

  it("marks a Parent Work Item the run stopped part-way through", () => {
    const value = { report: { results: [{ parent: { id: "1", title: "A" }, tasksCalculated: [{ title: "Design" }, { title: "Build" }], tasksCreated: [{ id: "5", title: "Design" }], success: true, stoppedEarly: true }] } };
    expect(parseGenerateReport(value).results[0]).toMatchObject({ stoppedEarly: true, tasksPlanned: [{ title: "Design" }, { title: "Build" }] });
  });

  it("reads a resumed Parent's existing Tasks, the children not in the plan, and whether it was complete", () => {
    const value = {
      report: {
        results: [{
          parent: { id: "1", title: "A" },
          tasksCalculated: [{ title: "Build" }],
          tasksCreated: [],
          success: true,
          resume: { existing: [{ title: "Design", workItemId: "E1" }], notInPlan: [{ title: "Spike", workItemId: "E9" }], complete: false },
        }],
      },
    };
    expect(parseGenerateReport(value).results[0]?.resume).toEqual({
      existing: [{ title: "Design", workItemId: "E1" }],
      notInPlan: [{ title: "Spike", workItemId: "E9" }],
      complete: false,
    });
  });

  it("keeps each existing Task's link, so it can be opened to check it is the right Task", () => {
    const value = {
      report: {
        results: [{
          parent: { id: "1", title: "A" }, tasksCalculated: [], tasksCreated: [], success: true,
          resume: { existing: [{ title: "Design", workItemId: "E1", url: "https://dev.azure.com/org/P/_workitems/edit/E1" }], notInPlan: [{ title: "Spike", workItemId: "E9" }], complete: true },
        }],
      },
    };
    expect(parseGenerateReport(value).results[0]?.resume).toEqual({
      existing: [{ title: "Design", workItemId: "E1", url: "https://dev.azure.com/org/P/_workitems/edit/E1" }],
      notInPlan: [{ title: "Spike", workItemId: "E9" }],
      complete: true,
    });
  });

  it("reads the Parent Work Items excludeIfHasTasks skipped that look partly created, dropping malformed ones", () => {
    const value = {
      report: {
        results: [],
        partlyCreated: [{ parentId: "7", title: "Login", tasksExisting: 2, tasksPlanned: 6 }, { parentId: "8" }],
      },
    };
    expect(parseGenerateReport(value).partlyCreated).toEqual([{ parentId: "7", title: "Login", tasksExisting: 2, tasksPlanned: 6 }]);
  });

  it("reads a report from before partly created Parent Work Items were reported as having none", () => {
    expect(parseGenerateReport({ report: { results: [] } }).partlyCreated).toEqual([]);
  });

  const drift = {
    estimate: [{ title: "Design", workItemId: "5001", url: "https://dev.azure.com/x/_workitems/edit/5001", current: 3, planned: 8 }, { title: "Build", workItemId: "5002", planned: 5 }],
    estimateUnit: "hours",
    revision: { current: "3", recorded: ["2", null] },
    missing: [{ title: "Review" }],
    notInPlan: [{ title: "Spike", workItemId: "5009" }],
    otherTemplates: ["template:bugfix"],
    unresolvedEstimate: { action: "blank", reason: "No Parent Estimate" },
  };
  const row = { parent: { id: "1", title: "A" }, tasksCalculated: [], tasksCreated: [], success: true };

  it("keeps every kind of Plan Drift a dry run reports for a Parent Work Item", () => {
    expect(parseGenerateReport({ report: { results: [{ ...row, planDrift: drift }] } }).results[0]?.planDrift).toEqual(drift);
  });

  it("tells 'no drift' apart from a Parent Work Item with no Atomize-created Tasks", () => {
    const empty = { estimate: [], missing: [], notInPlan: [], otherTemplates: [] };
    const report = parseGenerateReport({ report: { results: [{ ...row, planDrift: empty }, row] } });
    expect(report.results.map((result) => result.planDrift)).toEqual([empty, undefined]);
  });

  it("keeps which not-in-plan children of a Resume the Plan Drift covers", () => {
    const covered = { ...drift, coveredNotInPlan: ["9"] };
    expect(parseGenerateReport({ report: { results: [{ ...row, planDrift: covered }] } }).results[0]?.planDrift).toEqual(covered);
  });

  it("keeps the Plan Drift of Parent Work Items excludeIfHasTasks skipped, and how many drifted", () => {
    const value = { report: { results: [], parentsWithDrift: 1, skippedPlanDrift: [{ parentId: "7", title: "Login", planDrift: drift }, { parentId: "8", title: "No drift field" }] } };
    const report = parseGenerateReport(value);
    expect(report.skippedPlanDrift).toEqual([{ parentId: "7", title: "Login", planDrift: drift }]);
    expect(report.parentsWithDrift).toBe(1);
  });

  it("rejects a response with no report object", () => {
    expect(() => parseGenerateReport({})).toThrow("unexpected response");
  });
});

describe("parseGenerateProgressEvent", () => {
  it("parses a task_created event with its Parent Work Item and task", () => {
    const value = { type: "task_created", parent: { id: "1031", title: "Add OAuth login" }, task: { id: "5001", title: "Design" } };
    expect(parseGenerateProgressEvent(value)).toEqual({
      type: "task_created",
      parent: { id: "1031", title: "Add OAuth login" },
      task: { id: "5001", title: "Design" },
      error: undefined,
      totalParents: undefined,
      completedParents: undefined,
    });
  });

  it("returns undefined for a payload with no type", () => {
    expect(parseGenerateProgressEvent({})).toBeUndefined();
  });

  it("returns undefined for a non-object payload", () => {
    expect(parseGenerateProgressEvent("not an event")).toBeUndefined();
  });
});
