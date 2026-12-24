import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { TimingsRecord } from "@sppg2001/atomize-core/utils/run-timings";
import { E2EWorkspace, mockParent } from "./harness";

/**
 * Covers the Generation Run and estimation changes: Mock Preview as a dry run (#315), the Atomizer
 * owning batching and Parent queries (#314, #316), estimating from one reading of the Parent Estimate
 * (#323, #324), and Task creation against the Mock platform (#301).
 */
type PreviewTask = { title: string; estimation?: number; estimationPercent?: number };
type PreviewJson = {
  tasks: PreviewTask[];
  skippedTasks: Array<{ title: string; reason: string }>;
  estimateUnit?: string;
  unresolvedEstimate?: { action: "blank" | "skip"; reason: string };
  estimationSummary: { parentEstimation: number; totalTaskEstimation: number; percentageUsed: number };
};
type Report = {
  parentsProcessed: number;
  parentsSuccess: number;
  parentsFailed: number;
  tasksCalculated: number;
  tasksCreated: number;
  dryRun: boolean;
  results: Array<{ parent: { id: string; description?: string }; success: boolean; error?: string; tasksCalculated: PreviewTask[]; tasksCreated: unknown[] }>;
};

let ws: E2EWorkspace;
beforeEach(async () => { ws = await E2EWorkspace.create(); });
afterEach(async () => { await ws.dispose(); });

const preview = (file: string, parent: Record<string, unknown>) =>
  ws.runJson<PreviewJson>(["preview", ws.file(file), "--mock-parent", mockParent(parent)]);

const estimates = (tasks: PreviewTask[]) => tasks.map((task) => [task.title, task.estimation]);

async function generate(file: string, ...flags: string[]): Promise<{ report: Report; exitCode: number; stdout: string }> {
  const output = join(ws.root, `report-${Math.random().toString(36).slice(2)}.json`);
  const result = await ws.run(["generate", file.startsWith("template:") ? file : ws.file(file), "--platform", "mock", "-o", output, "-q", ...flags]);
  return { report: JSON.parse(await ws.read(output)) as Report, exitCode: result.exitCode, stdout: result.stdout };
}

describe("preview --mock-parent", () => {
  test("converts, distributes, repeats, conditions and fixes Task Estimates; stdout is only JSON", async () => {
    const { json, exitCode, stderr } = await preview("features.atomize.yaml", { estimation: 5, tags: ["frontend", "security"], assignedTo: "dev@example.com" });

    expect(exitCode).toBe(0);
    // These Task Estimates add up to 21 of 20 hours, which a real run warns about; a preview stays quiet.
    expect(stderr).toBe("");
    expect(estimates(json.tasks)).toEqual([
      ["Design Checkout", 4],
      ["Review (1)", 1],
      ["Review (2)", 1],
      ["Review (3)", 1],
      ["UI polish", 3],
      ["Sync meeting", 1],
      ["Build Checkout", 8],
      ["Security check", 2],
    ]);
    expect(json.skippedTasks).toEqual([]);
    expect(json.estimateUnit).toBe("hours");
    expect(json.estimationSummary).toEqual({ parentEstimation: 20, totalTaskEstimation: 21, percentageUsed: 105 });
  });

  test("skips a conditional Task whose condition isn't met and uses the default percent", async () => {
    const { json } = await preview("features.atomize.yaml", { estimation: 5, tags: ["backend"] });
    const percentOf = (title: string) => json.tasks.find((task) => task.title === title)?.estimationPercent;

    expect(json.skippedTasks.map((task) => task.title)).toEqual(["Security check"]);
    // Both are 5% as written, then scaled up together to fill the Parent Work Item.
    expect(percentOf("UI polish")).toBe(percentOf("Review (1)"));
  });

  test("reads a t-shirt size through a table with multipliers", async () => {
    const { json } = await preview("tshirt.atomize.yaml", { customFields: { "Custom.Size": "0.5XL" } });

    expect(estimates(json.tasks)).toEqual([["Build", 6.5], ["Test", 1.5]]);
    expect(json.estimationSummary.parentEstimation).toBe(8);
  });

  test("an Unresolvable Parent Estimate leaves Task Estimates blank but keeps fixed ones", async () => {
    const { json } = await preview("unresolved-blank.atomize.yaml", {});

    expect(json.unresolvedEstimate?.action).toBe("blank");
    expect(estimates(json.tasks)).toEqual([["Build", undefined], ["Fixed", 2], ["Test", undefined]]);
  });

  test("an Unresolvable Parent Estimate can skip the Parent Work Item", async () => {
    const { json } = await preview("unresolved-skip.atomize.yaml", {});

    expect(json.unresolvedEstimate?.action).toBe("skip");
    expect(json.tasks).toEqual([]);
  });

  test("an Unresolvable Parent Estimate can fall back to the default", async () => {
    const { json } = await preview("unresolved-use-default.atomize.yaml", {});

    expect(json.unresolvedEstimate).toBeUndefined();
    expect(estimates(json.tasks)).toEqual([["Build", 3.6], ["Fixed", 2], ["Test", 2.4]]);
    expect(json.estimationSummary.parentEstimation).toBe(6);
  });

  test("normalize always scales over-allocation to 100%; never and auto keep it", async () => {
    const percents = async (file: string) =>
      (await preview(file, { estimation: 10, tags: [] })).json.tasks.map((task) => task.estimationPercent);

    expect(await percents("over-always.atomize.yaml")).toEqual([60, 40]);
    expect(await percents("over-never.atomize.yaml")).toEqual([90, 60]);
    expect(await percents("over-auto.atomize.yaml")).toEqual([90, 60]);
  });

  test("fails when the active allocation breaks taskEstimationRange", async () => {
    const result = await ws.run(["preview", ws.file("range.atomize.yaml"), "--mock-parent", mockParent({ estimation: 10 })]);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    // Only the error itself, not the run's own "Error processing Parent Work Item" log lines.
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(result.stderr).toContain("Error: Task allocation violates validation.taskEstimationRange");
  });

  test("rejects a Mock Parent that isn't a JSON object", async () => {
    const result = await ws.run(["preview", ws.file("features.atomize.yaml"), "--mock-parent", "[1,2]"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("JSON object");
  });

  test("--inspect lists the Parent fields the Template reads", async () => {
    const { json, exitCode } = await ws.runJson<{ fields: Array<{ name: string }> }>(["preview", ws.file("tshirt.atomize.yaml"), "--inspect"]);
    expect(exitCode).toBe(0);
    expect(json.fields.map((field) => field.name)).toContain("Custom.Size");
  });

  test("previews a composed Catalog Template", async () => {
    const { json, exitCode } = await ws.runJson<PreviewJson>(["preview", "template:proj-child", "--mock-parent", mockParent({ estimation: 10 })]);
    expect(exitCode).toBe(0);
    expect(json.tasks.map((task) => task.title)).toContain("Write project docs");
  });
});

describe("the JSON report's shape", () => {
  const args = ["--platform", "mock", "--parent", "STORY-001"];
  const expectParentShape = (report: Record<string, unknown>) => {
    expect(report).toMatchObject({ schemaVersion: 2, parentsProcessed: 1, parentsSuccess: 1, parentsFailed: 0 });
    expect(report.results).toEqual([expect.objectContaining({ parent: expect.objectContaining({ id: "STORY-001" }) })]);
    expect(Object.keys(report).filter((key) => /stor(y|ies)/i.test(key))).toEqual([]);
  };

  test("--json and --output carry schemaVersion and the Parent field names", async () => {
    const output = join(ws.root, "report.json");
    const { json } = await ws.runJson<Record<string, unknown>>(["generate", ws.file("features.atomize.yaml"), ...args, "--json", "-o", output]);

    expectParentShape(json);
    expectParentShape(JSON.parse(await ws.read(output)));
  });

  test("--json-stream carries schemaVersion on every line, and names Parent events", async () => {
    const result = await ws.run(["generate", ws.file("features.atomize.yaml"), ...args, "--json-stream"]);
    const lines = result.stdout.trim().split("\n").map((line) => JSON.parse(line));

    expect(lines.map((line) => line.schemaVersion)).toEqual(lines.map(() => 2));
    expect(lines.map((line) => line.data.type).filter(Boolean)).toEqual(["parent_start", "parent_complete"]);
    expectParentShape(lines.at(-1).data);
  });
});

describe("the deprecated --story flag names", () => {
  test("--story still picks Parent Work Items, with a notice on stderr that keeps stdout JSON", async () => {
    const { json, exitCode, stderr } = await ws.runJson<Report>(["generate", ws.file("features.atomize.yaml"), "--platform", "mock", "--story", "STORY-002", "--json"]);

    expect(exitCode).toBe(0);
    expect(json.results.map((result) => result.parent.id)).toEqual(["STORY-002"]);
    expect(stderr).toContain("--story is deprecated; use --parent");
  });

  test("--story-concurrency still sets how many Parent Work Items run at once", async () => {
    const timings = join(ws.root, "timings.json");
    const result = await ws.run(["generate", ws.file("features.atomize.yaml"), "--platform", "mock", "--story-concurrency", "2", "--timings", timings, "-q"]);

    expect((JSON.parse(await ws.read(timings)) as TimingsRecord).run.parentConcurrency).toBe(2);
    expect(result.stderr).toContain("--story-concurrency is deprecated; use --parent-concurrency");
  });

  test("--mock-story still previews, with a notice on stderr", async () => {
    const { json, exitCode, stderr } = await ws.runJson<PreviewJson>(["preview", ws.file("features.atomize.yaml"), "--mock-story", mockParent({ estimation: 10 })]);

    expect(exitCode).toBe(0);
    expect(json.tasks.length).toBeGreaterThan(0);
    expect(stderr).toContain("--mock-story is deprecated; use --mock-parent");
  });

  test("help lists only the new names", async () => {
    const generateHelp = (await ws.run(["generate", "--help"])).stdout;
    const previewHelp = (await ws.run(["preview", "--help"])).stdout;

    expect(generateHelp).toContain("--parent <ids...>");
    expect(previewHelp).toContain("--mock-parent <json>");
    expect(`${generateHelp}${previewHelp}`).not.toMatch(/--(mock-)?story/);
  });
});

describe("generate --platform mock", () => {
  test("a dry run calculates Tasks for every matching Parent Work Item and creates none", async () => {
    const { report, exitCode, stdout } = await generate("features.atomize.yaml");

    expect(exitCode).toBe(0);
    expect(stdout).toContain("Dry run complete for 7 Parent Work Items.");
    expect(report).toMatchObject({ dryRun: true, parentsProcessed: 7, parentsSuccess: 7, parentsFailed: 0, tasksCalculated: 50, tasksCreated: 0 });
  });

  test("--execute creates every calculated Task, Parent Work Item by Parent Work Item", async () => {
    const { report, exitCode } = await generate("features.atomize.yaml", "--execute", "--auto-approve");

    expect(exitCode).toBe(0);
    expect(report).toMatchObject({ dryRun: false, parentsProcessed: 7, tasksCalculated: 50, tasksCreated: 50 });
    for (const result of report.results) {
      expect(result.success).toBe(true);
      expect(result.tasksCreated).toHaveLength(result.tasksCalculated.length);
    }
  });

  test("the written report leaves out Parent descriptions unless asked", async () => {
    const { report } = await generate("features.atomize.yaml");
    expect(report.results.every((result) => result.parent.description === undefined)).toBe(true);
  });

  test("--parent processes only the given Parent Work Item, bypassing the filter", async () => {
    const { report } = await generate("features.atomize.yaml", "--parent", "STORY-002");
    expect(report.results.map((result) => result.parent.id)).toEqual(["STORY-002"]);
  });

  test("--limit caps the Parents processed", async () => {
    const { report } = await generate("features.atomize.yaml", "--limit", "2");
    expect(report.parentsProcessed).toBe(2);
  });

  test("Mock Preview shows the same Tasks as a dry run of the same Parent Work Item", async () => {
    const { report } = await generate("features.atomize.yaml", "--parent", "STORY-002");
    const live = report.results[0];
    if (!live) throw new Error("the dry run did not process STORY-002");

    const { json } = await preview("features.atomize.yaml", {
      id: "STORY-002",
      title: "Create user profile dashboard",
      state: "Active",
      estimation: 5,
      tags: ["frontend", "react", "ui"],
    });
    expect(estimates(json.tasks)).toEqual(estimates(live.tasksCalculated));
  });

  test("stops at the first failing Parent Work Item, or keeps going with --continue-on-error, creating nothing for a failed one", async () => {
    // Parent Work Items tagged "api" activate a Task whose share breaks taskEstimationRange; the others are fine.
    const continuing = await generate("runtime-range.atomize.yaml", "--execute", "--auto-approve", "--continue-on-error");
    // Parent Work Items already under way still finish, so take them one at a time to see the run stop.
    const stopping = await generate("runtime-range.atomize.yaml", "--execute", "--auto-approve", "--parent-concurrency", "1");

    expect(continuing.report).toMatchObject({ parentsProcessed: 7, parentsFailed: 4, parentsSuccess: 3, tasksCreated: 12 });
    for (const result of continuing.report.results) {
      if (!result.success) {
        expect(result.error).toContain("taskEstimationRange");
        expect(result.tasksCreated).toEqual([]);
      }
    }
    expect(stopping.report.results.length).toBeLessThan(7);
  });

  test("keeps over-allocation in a non-interactive run", async () => {
    const { report, exitCode } = await generate("over-auto.atomize.yaml", "--parent", "STORY-001");

    expect(exitCode).toBe(0);
    expect(report.results[0]?.tasksCalculated.map((task) => task.estimationPercent)).toEqual([90, 60]);
  });

  test("generates from a composed project Catalog Template", async () => {
    const { report, exitCode } = await generate("template:proj-child", "--parent", "STORY-001");

    expect(exitCode).toBe(0);
    expect(report.results[0]?.tasksCalculated.map((task) => task.title)).toContain("Write project docs");
  });
});

/**
 * Finishing a Parent Work Item a stopped run left partly created (#331). STORY-007 in the Mock data already
 * has "Design export API", the first of export.atomize.yaml's three Tasks.
 */
describe("generate --resume and stopping a run", () => {
  type StoppedReport = Report & {
    stopped?: { reason: string; parentsNotStarted: string[] };
    partlyCreated: Array<{ parentId: string; title: string; tasksExisting: number; tasksPlanned: number }>;
  };

  test("--parent with --resume creates only the Parent's missing Tasks", async () => {
    const { report, exitCode } = await generate("export.atomize.yaml", "--parent", "STORY-007", "--resume", "--execute", "--auto-approve");

    expect(exitCode).toBe(0);
    // Tasks are created concurrently, so their order isn't fixed.
    expect(report.results[0]?.tasksCreated.map((task) => (task as { title: string }).title).sort()).toEqual(["Build export", "Test export"]);
  });

  test("--resume without --parent is refused before anything runs", async () => {
    const result = await ws.run(["generate", ws.file("export.atomize.yaml"), "--platform", "mock", "--resume"]);

    expect(result.exitCode).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain("--resume needs --parent");
  });

  test("a plain run skips the partly created Parent Work Item and prints the command to finish it", async () => {
    const { report, stdout } = await generate("export.atomize.yaml", "--parent", "STORY-007", "STORY-001");

    expect((report as StoppedReport).partlyCreated).toEqual([
      { parentId: "STORY-007", title: "Implement data export feature", tasksExisting: 1, tasksPlanned: 3 },
    ]);
    // The printed command quotes the path when it holds characters a shell would act on, as a
    // Windows temp path does (\ and ~); on Windows it uses double quotes, which cmd.exe reads.
    const template = ws.file("export.atomize.yaml");
    const quote = process.platform === "win32" ? '"' : "'";
    const templateArg = /^[\w@%+=:,./-]+$/.test(template) ? template : `${quote}${template}${quote}`;
    expect(stdout).toContain(`To finish: atomize generate ${templateArg} --parent STORY-007 --resume --execute`);
  });

  // Windows has no SIGINT to send a child process: Bun's kill("SIGINT") terminates it outright, so
  // the CLI's handler never runs.
  test.skipIf(process.platform === "win32")("Ctrl+C stops the run cleanly: no new work starts, the report is printed, and it exits 4", async () => {
    let interrupted = false;
    const result = await ws.runWhile(
      ["generate", ws.file("features.atomize.yaml"), "--platform", "mock", "--execute", "--auto-approve", "--json-stream", "--parent-concurrency", "1"],
      (line, proc) => {
        if (!interrupted && line.includes('"type":"task_created"')) {
          interrupted = true;
          proc.kill("SIGINT");
        }
      },
    );

    expect(result.exitCode).toBe(4);
    const reportLine = result.stdout.trim().split("\n").at(-1) ?? "";
    const report = (JSON.parse(reportLine) as { event: string; data: StoppedReport }).data;
    expect(report.stopped?.reason).toBe("cancelled");
    // One Parent Work Item at a time: the one being worked on is reported (whole or stopped early, depending on
    // how many of its Tasks were already under way), and none after it started.
    expect(report.results.map((r) => r.parent.id)).toEqual(["STORY-001"]);
    expect(report.stopped?.parentsNotStarted).toEqual(["STORY-002", "STORY-003", "STORY-004", "STORY-005", "STORY-006", "STORY-007"]);
  });
});

describe("generate --timings", () => {
  test("writes where the run spent its time, and leaves the report unchanged", async () => {
    const file = join(ws.root, "timings.json");
    const { report, exitCode } = await generate(
      "features.atomize.yaml", "--execute", "--auto-approve", "--parent-concurrency", "2", "--timings", file,
    );

    expect(exitCode).toBe(0);
    expect(report.tasksCreated).toBeGreaterThan(0);
    const timings = JSON.parse(await ws.read(file)) as TimingsRecord;
    expect(timings.version).toBe(1);
    expect(timings.phases.map((phase) => phase.name)).toEqual(["connect", "fieldSchema", "parentQuery", "processParents"]);
    expect(timings.run.parentConcurrency).toBe(2);
    expect(timings.parents).toHaveLength(timings.run.parents ?? -1);
    expect(timings.parents.every((parent) => parent.outcome === "success")).toBe(true);
  });

  test("a timings file that can't be written is a warning, not a failed run", async () => {
    const file = join(ws.root, "missing-dir", "timings.json");
    const output = join(ws.root, "report.json");
    const result = await ws.run(["generate", ws.file("features.atomize.yaml"), "--platform", "mock", "-o", output, "-q", "--timings", file]);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(await ws.read(output)).parentsProcessed).toBeGreaterThan(0);
    expect(result.stderr).toContain("Couldn't save timings");
  });

  test("is hidden from --help", async () => {
    const result = await ws.run(["generate", "--help"]);

    expect(result.stdout).not.toContain("--timings");
    expect(result.stdout).not.toContain("batch-create");
  });
});
