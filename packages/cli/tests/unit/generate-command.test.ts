import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AtomizationReport } from "@sppg2001/atomize-core/core/atomizer";
import { writeReportFile } from "@sppg2001/atomize-core/core/report-formatter";
import {
  buildJsonOutput,
  buildJsonStreamReportLine,
  getJsonStreamConflictError,
  getNonInteractiveLiveExecutionError,
  makeGenerateCommand,
  parseConcurrency,
  printReport,
  reportExitCode,
  resolveCommandLogLevel,
  resolveGenerateOutputPolicy,
  shellArg,
} from "@/cli/commands/generate.command";
import { ExitCode } from "@/cli/utilities/exit-codes";

// ─── helpers ──────────────────────────────────────────────────────────────────

const noop = () => {};

function makeReport(overrides: Partial<AtomizationReport> = {}): AtomizationReport {
  return {
    schemaVersion: 2,
    templateName: "test-template",
    parentsProcessed: 1,
    parentsSuccess: 1,
    parentsFailed: 0,
    tasksCalculated: 3,
    tasksCreated: 3,
    tasksSkipped: 0,
    executionTime: 42,
    dryRun: false,
    results: [],
    errors: [],
    warnings: [],
    partlyCreated: [],
    ...overrides,
  };
}

// ─── parseConcurrency ─────────────────────────────────────────────────────────

describe("parseConcurrency", () => {
  test("passes through valid values unchanged", () => {
    const result = parseConcurrency(
      { taskConcurrency: "8", parentConcurrency: "4", dependencyConcurrency: "3" },
      noop,
    );
    expect(result).toEqual({ taskConcurrency: 8, parentConcurrency: 4, dependencyConcurrency: 3 });
  });

  test("clamps task concurrency above max (20) to default (5)", () => {
    const warnings: string[] = [];
    const result = parseConcurrency(
      { taskConcurrency: "25", parentConcurrency: "3", dependencyConcurrency: "5" },
      (msg) => warnings.push(msg),
    );
    expect(result.taskConcurrency).toBe(5);
    expect(warnings.some((w) => w.includes("Task concurrency"))).toBe(true);
  });

  test("accepts parent concurrency up to 20, above the default of 10", () => {
    const warnings: string[] = [];
    const result = parseConcurrency(
      { taskConcurrency: "5", parentConcurrency: "20", dependencyConcurrency: "5" },
      (msg) => warnings.push(msg),
    );
    expect(result.parentConcurrency).toBe(20);
    expect(warnings).toEqual([]);
  });

  test("clamps parent concurrency above max (20) to default (10)", () => {
    const warnings: string[] = [];
    const result = parseConcurrency(
      { taskConcurrency: "5", parentConcurrency: "25", dependencyConcurrency: "5" },
      (msg) => warnings.push(msg),
    );
    expect(result.parentConcurrency).toBe(10);
    expect(warnings.some((w) => w.includes("Parent concurrency") && w.includes("default (10)"))).toBe(true);
  });

  test("clamps dependency concurrency above max (10) to default (5)", () => {
    const warnings: string[] = [];
    const result = parseConcurrency(
      { taskConcurrency: "5", parentConcurrency: "3", dependencyConcurrency: "99" },
      (msg) => warnings.push(msg),
    );
    expect(result.dependencyConcurrency).toBe(5);
    expect(warnings.some((w) => w.includes("Dependency concurrency"))).toBe(true);
  });

  test("clamps zero values to defaults", () => {
    const result = parseConcurrency(
      { taskConcurrency: "0", parentConcurrency: "0", dependencyConcurrency: "0" },
      noop,
    );
    expect(result).toEqual({ taskConcurrency: 5, parentConcurrency: 10, dependencyConcurrency: 5 });
  });

  test("accepts boundary values (min=1, max=20 for tasks)", () => {
    const result = parseConcurrency(
      { taskConcurrency: "1", parentConcurrency: "1", dependencyConcurrency: "1" },
      noop,
    );
    expect(result).toEqual({ taskConcurrency: 1, parentConcurrency: 1, dependencyConcurrency: 1 });
  });

  test("does not print a warning when values are within range", () => {
    const warnings: string[] = [];
    parseConcurrency(
      { taskConcurrency: "5", parentConcurrency: "3", dependencyConcurrency: "5" },
      (msg) => warnings.push(msg),
    );
    expect(warnings).toHaveLength(0);
  });

  test("handles non-numeric strings by falling back to defaults", () => {
    const result = parseConcurrency(
      { taskConcurrency: "abc", parentConcurrency: "xyz", dependencyConcurrency: "!" },
      noop,
    );
    // parseInt("abc") → NaN → || 5 default; all within range so no clamping
    expect(result).toEqual({ taskConcurrency: 5, parentConcurrency: 10, dependencyConcurrency: 5 });
  });
});

// ─── printReport ──────────────────────────────────────────────────────────────

describe("printReport", () => {
  let consoleSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    consoleSpy = spyOn(console, "log").mockImplementation(noop);
  });

  afterEach(() => {
    consoleSpy.mockRestore();
  });

  test("returns NoMatch when no Parent Work Items were processed", () => {
    const code = printReport(makeReport({ parentsProcessed: 0 }), { verbose: false }, false);
    expect(code).toBe(ExitCode.NoMatch);
  });

  test("prints parent-ID-specific message when no Parent Work Items found via --parent", () => {
    printReport(makeReport({ parentsProcessed: 0 }), { verbose: false }, false, ["123", "456"]);
    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("None of the specified Parent Work Items were found.");
    expect(calls).not.toContain("filter configuration");
  });

  test("prints hours rounded to two decimals, without floating-point noise", () => {
    printReport(
      makeReport({
        results: [
          {
            parent: { id: "S-1", title: "Parent Work Item", type: "User Story", state: "New" },
            success: true,
            tasksCalculated: [
              { title: "Review (1)", estimation: 1.3333333, estimationPercent: 10 },
              { title: "Review (2)", estimation: 1.2, estimationPercent: 10 },
            ],
            tasksCreated: [],
            estimateUnit: "hours",
            parentEstimate: 13,
            estimationSummary: { parentEstimation: 13, totalTaskEstimation: 13.000000000000002, difference: 0, percentageUsed: 100 },
          },
        ] as unknown as AtomizationReport["results"],
      }),
      { verbose: true },
      true,
    );
    const calls = consoleSpy.mock.calls.flat().join("\n");
    expect(calls).toContain("Distribution: 13 hours");
    expect(calls).toContain("Review (1): 1.33 hours");
    expect(calls).not.toContain("13.000000000000002");
  });

  test("returns Success when all Parent Work Items succeed (dry run)", () => {
    const code = printReport(
      makeReport({ parentsProcessed: 2, parentsSuccess: 2, parentsFailed: 0 }),
      { verbose: false },
      true,
    );
    expect(code).toBe(ExitCode.Success);
  });

  test("a live run's summary shows its run id, a dry run's shows none", () => {
    printReport(makeReport({ parentsProcessed: 1, parentsSuccess: 1, runId: "7f3a9c1e" }), { verbose: false }, false);
    expect(consoleSpy.mock.calls.flat().join("\n")).toContain("7f3a9c1e");

    consoleSpy.mockClear();
    printReport(makeReport({ parentsProcessed: 1, parentsSuccess: 1 }), { verbose: false }, true);
    expect(consoleSpy.mock.calls.flat().join("\n")).not.toContain("Run id");
  });

  test("returns Success when all Parent Work Items succeed (live run)", () => {
    const code = printReport(
      makeReport({ parentsProcessed: 1, parentsSuccess: 1, parentsFailed: 0 }),
      { verbose: false },
      false,
    );
    expect(code).toBe(ExitCode.Success);
  });

  test("returns Failure when any Parent Work Item fails", () => {
    const code = printReport(
      makeReport({ parentsProcessed: 3, parentsSuccess: 2, parentsFailed: 1 }),
      { verbose: false },
      false,
    );
    expect(code).toBe(ExitCode.Failure);
  });

  test("returns Failure when all Parent Work Items fail", () => {
    const code = printReport(
      makeReport({ parentsProcessed: 2, parentsSuccess: 0, parentsFailed: 2 }),
      { verbose: false },
      false,
    );
    expect(code).toBe(ExitCode.Failure);
  });

  test("prints Parent Work Item details when verbose is true", () => {
    const report = makeReport({
      parentsProcessed: 1,
      parentsSuccess: 1,
      parentsFailed: 0,
      results: [
        {
          success: true,
          parent: { id: "AB#1", title: "Parent Work Item One", estimation: 5 } as never,
          tasksCalculated: [
            { title: "Dev task", estimation: 3, estimationPercent: 60 } as never,
          ],
          tasksCreated: [],
        },
      ],
    });

    printReport(report, { verbose: true }, false);

    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("Dev task");
  });

  test("prints dry-run footer when dryRun is true", () => {
    printReport(makeReport(), { verbose: false }, true);
    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("Dry run");
  });

  test("prints warnings when present", () => {
    printReport(
      makeReport({ warnings: ["estimation exceeds 100%"] }),
      { verbose: false },
      false,
    );
    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("estimation exceeds 100%");
  });

  test("sanitizes warning output before printing", () => {
    printReport(
      makeReport({ warnings: ["bad\u001b[31m-warning"] }),
      { verbose: false },
      false,
    );
    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("bad-warning");
    expect(calls).not.toContain("\u001b[31m");
  });

  test("prints errors when present", () => {
    printReport(
      makeReport({
        parentsFailed: 1,
        errors: [{ parentId: "AB#9", error: "connection timeout" }],
      }),
      { verbose: false },
      false,
    );
    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("AB#9");
    expect(calls).toContain("connection timeout");
  });

  test("prints only concise completion output in quiet mode", () => {
    printReport(
      makeReport({ parentsProcessed: 2, parentsSuccess: 2, tasksCreated: 4 }),
      { verbose: false, quiet: true },
      false,
    );

    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("Created 4 tasks for 2 Parent Work Items.");
    expect(calls).not.toContain("Summary:");
    expect(calls).not.toContain("Details:");
  });

  test("prints concise failure output in quiet mode", () => {
    printReport(
      makeReport({
        parentsProcessed: 2,
        parentsSuccess: 1,
        parentsFailed: 1,
        errors: [{ parentId: "AB#9", error: "connection timeout" }],
      }),
      { verbose: true, quiet: true },
      false,
    );

    const calls = consoleSpy.mock.calls.flat().join(" ");
    expect(calls).toContain("AB#9");
    expect(calls).toContain("Generation finished with 1 failed Parent Work Item.");
    expect(calls).not.toContain("Summary:");
    expect(calls).not.toContain("Details:");
  });
});

describe("getNonInteractiveLiveExecutionError", () => {
  test("returns undefined for dry-run mode", () => {
    expect(
      getNonInteractiveLiveExecutionError({
        dryRun: true,
        isTTYSession: false,
        autoApprove: false,
      }),
    ).toBeUndefined();
  });

  test("returns undefined for interactive live mode", () => {
    expect(
      getNonInteractiveLiveExecutionError({
        dryRun: false,
        isTTYSession: true,
        autoApprove: false,
      }),
    ).toBeUndefined();
  });

  test("returns undefined when non-interactive live mode is explicitly acknowledged", () => {
    expect(
      getNonInteractiveLiveExecutionError({
        dryRun: false,
        isTTYSession: false,
        autoApprove: true,
      }),
    ).toBeUndefined();
  });

  test("returns an error for non-interactive live mode without --yes", () => {
    expect(
      getNonInteractiveLiveExecutionError({
        dryRun: false,
        isTTYSession: false,
        autoApprove: false,
      }),
    ).toContain("--auto-approve");
  });
});

describe("resolveCommandLogLevel", () => {
  test("defaults to environment-driven logging when no flags are set", () => {
    expect(resolveCommandLogLevel({ quiet: false, verbose: false })).toBeUndefined();
  });

  test("uses debug logging when verbose mode is enabled", () => {
    expect(resolveCommandLogLevel({ quiet: false, verbose: true })).toBe("debug");
  });

  test("uses error-only logging when quiet mode is enabled", () => {
    expect(resolveCommandLogLevel({ quiet: true, verbose: false })).toBe("error");
  });
});

describe("resolveGenerateOutputPolicy", () => {
  test("uses standard output in normal mode", () => {
    expect(resolveGenerateOutputPolicy({ quiet: false, verbose: false })).toEqual({
      quiet: false,
      verbose: false,
      logLevel: undefined,
      showStandardOutput: true,
      showVerboseOutput: false,
      showClackStatus: true,
    });
  });

  test("enables verbose output in verbose mode", () => {
    expect(resolveGenerateOutputPolicy({ quiet: false, verbose: true })).toEqual({
      quiet: false,
      verbose: true,
      logLevel: "debug",
      showStandardOutput: true,
      showVerboseOutput: true,
      showClackStatus: true,
    });
  });

  test("suppresses non-essential output in quiet mode", () => {
    expect(resolveGenerateOutputPolicy({ quiet: true, verbose: false })).toEqual({
      quiet: true,
      verbose: false,
      logLevel: "error",
      showStandardOutput: false,
      showVerboseOutput: false,
      showClackStatus: false,
    });
  });
});

describe("writeReportFile", () => {
  test("writes sanitized report data by default", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "atomize-generate-test-"));
    const outputPath = join(tempDir, "report.json");

    try {
      await writeReportFile(
        outputPath,
        makeReport({
          results: [
            {
              success: true,
              parent: {
                id: "AB#1",
                title: "Parent Work Item One",
                description: "secret",
                customFields: { foo: "bar" },
                platformSpecific: { raw: true },
              } as never,
              tasksCalculated: [],
              tasksCreated: [],
            },
          ],
        }),
        false,
      );

      const raw = await readFile(outputPath, "utf-8");
      expect(raw).not.toContain("secret");
      expect(raw).not.toContain("customFields");
      expect(raw).not.toContain("platformSpecific");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("enforces strict file permissions where POSIX modes are supported", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "atomize-generate-test-"));
    const outputPath = join(tempDir, "report.json");

    try {
      await writeFile(outputPath, "{}", { encoding: "utf-8", mode: 0o644 });
      if (process.platform !== "win32") {
        await chmod(outputPath, 0o644);
      }

      await writeReportFile(outputPath, makeReport(), false);

      if (process.platform === "win32") {
        const raw = await readFile(outputPath, "utf-8");
        expect(raw).toContain("\"templateName\": \"test-template\"");
      } else {
        const mode = (await stat(outputPath)).mode & 0o777;
        expect(mode).toBe(0o600);
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("buildJsonOutput", () => {
  test("serializes the full report as compact JSON", () => {
    const report = makeReport();
    const { stdout } = buildJsonOutput(report);
    expect(stdout).toBe(JSON.stringify(report));
  });

  test("returns exit code 0 when no parents failed", () => {
    expect(buildJsonOutput(makeReport({ parentsFailed: 0 })).exitCode).toBe(ExitCode.Success);
  });

  test("returns exit code 1 when parents failed", () => {
    expect(buildJsonOutput(makeReport({ parentsFailed: 2 })).exitCode).toBe(ExitCode.Failure);
  });
});

describe("no-match exit code across output modes (#286)", () => {
  test("every output mode exits NoMatch when no Parent Work Items matched", () => {
    const report = makeReport({ parentsProcessed: 0, parentsSuccess: 0, tasksCalculated: 0, tasksCreated: 0 });
    expect(reportExitCode(report)).toBe(ExitCode.NoMatch);
    expect(buildJsonOutput(report).exitCode).toBe(ExitCode.NoMatch);
    expect(buildJsonStreamReportLine(report).exitCode).toBe(ExitCode.NoMatch);
  });

  test("failed Parent Work Items still exit Failure in every output mode", () => {
    const report = makeReport({ parentsProcessed: 2, parentsFailed: 1 });
    expect(buildJsonOutput(report).exitCode).toBe(ExitCode.Failure);
    expect(buildJsonStreamReportLine(report).exitCode).toBe(ExitCode.Failure);
  });
});

describe("JSON output help text (#286)", () => {
  test("--json and --json-stream say they run a dry run unless --execute is passed", () => {
    const command = makeGenerateCommand(() => { throw new Error("not run"); }, {} as never, {} as never);
    for (const flag of ["--json", "--json-stream"]) {
      const description = command.options.find(option => option.long === flag)?.description ?? "";
      expect(description).toContain("Runs a dry run unless --execute is passed");
      expect(description).not.toContain("implies dry-run");
    }
  });
});

describe("buildJsonStreamReportLine", () => {
  test("wraps the report in a report envelope", () => {
    const report = makeReport();
    const { line } = buildJsonStreamReportLine(report);
    const parsed = JSON.parse(line);
    expect(parsed.event).toBe("report");
    expect(parsed.data).toEqual(report);
  });

  test("returns exit code 0 when no parents failed", () => {
    expect(buildJsonStreamReportLine(makeReport({ parentsFailed: 0 })).exitCode).toBe(ExitCode.Success);
  });

  test("returns exit code 1 when parents failed", () => {
    expect(buildJsonStreamReportLine(makeReport({ parentsFailed: 2 })).exitCode).toBe(ExitCode.Failure);
  });
});

describe("getJsonStreamConflictError", () => {
  test("returns undefined when neither flag is set", () => {
    expect(getJsonStreamConflictError({ json: false, jsonStream: false })).toBeUndefined();
  });

  test("returns undefined when only --json is set", () => {
    expect(getJsonStreamConflictError({ json: true, jsonStream: false })).toBeUndefined();
  });

  test("returns undefined when only --json-stream is set", () => {
    expect(getJsonStreamConflictError({ json: false, jsonStream: true })).toBeUndefined();
  });

  test("returns an error message when both flags are set", () => {
    const error = getJsonStreamConflictError({ json: true, jsonStream: true });
    expect(error).toContain("--json-stream");
    expect(error).toContain("--json");
  });
});

// ─── stopped and partly created Parent Work Items (#331) ───────────────────────────────

describe("printReport for a run that stopped or skipped partly created Parent Work Items", () => {
  let consoleSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    consoleSpy = spyOn(console, "log").mockImplementation(noop);
  });
  afterEach(() => {
    consoleSpy.mockRestore();
  });
  const printed = () => consoleSpy.mock.calls.flat().join("\n");

  const stoppedReport = makeReport({
    parentsProcessed: 4,
    results: [
      {
        parent: { id: "1", title: "Done", type: "User Story", state: "New" },
        success: true,
        tasksCalculated: [{ title: "A" }],
        tasksCreated: [{ id: "T1", title: "A", type: "Task", state: "New" }],
      },
      {
        parent: { id: "2", title: "Half", type: "User Story", state: "New" },
        success: true,
        stoppedEarly: true,
        tasksCalculated: [{ title: "A" }, { title: "B" }, { title: "C" }],
        tasksCreated: [{ id: "T2", title: "A", type: "Task", state: "New" }],
      },
    ],
    stopped: { reason: "timedOut", message: "Generation timed out: no progress for 6 min.", parentsNotStarted: ["3", "4"] },
  });

  test("lists each Parent Work Item that stopped early with the command to finish it", () => {
    printReport(stoppedReport, { verbose: false, templateRef: "template:backend-api" }, false);

    expect(printed()).toContain("Generation timed out: no progress for 6 min.");
    expect(printed()).toContain("2: Half · 1 of 3 Tasks created");
    // A Resume of a Parent Work Item with no Tasks creates all of them, so one command finishes both kinds.
    expect(printed()).toContain("To finish: atomize generate template:backend-api --parent 2 3 4 --resume --execute");
    expect(printed()).toContain("3, 4: not started");
  });

  test("still prints the command to finish in quiet mode", () => {
    printReport(stoppedReport, { verbose: false, quiet: true, templateRef: "./my templates/a.yaml" }, false);

    const template = process.platform === "win32" ? '"./my templates/a.yaml"' : "'./my templates/a.yaml'";
    expect(printed()).toContain(`To finish: atomize generate ${template} --parent 2 3 4 --resume --execute`);
  });

  test("quotes a printed argument in the way the platform's shells read", () => {
    expect(shellArg("template:backend-api", "darwin")).toBe("template:backend-api");
    expect(shellArg("C:\\Temp\\a.yaml", "win32")).toBe('"C:\\Temp\\a.yaml"');
    expect(shellArg("./my templates/a.yaml", "win32")).toBe('"./my templates/a.yaml"');
    expect(shellArg('say "hi"', "win32")).toBe('"say ""hi"""');
    expect(shellArg("./my templates/a.yaml", "linux")).toBe("'./my templates/a.yaml'");
    expect(shellArg("it's.yaml", "darwin")).toBe("'it'\\''s.yaml'");
  });

  test("lists Parent Work Items skipped by excludeIfHasTasks that look partly created, with the command to resume them", () => {
    printReport(
      makeReport({
        partlyCreated: [
          { parentId: "7", title: "Login", tasksExisting: 2, tasksPlanned: 6 },
          { parentId: "8", title: "Logout", tasksExisting: 1, tasksPlanned: 6 },
        ],
      }),
      { verbose: false, templateRef: "template:backend-api" },
      true,
    );

    expect(printed()).toContain("7: Login · 2 of 6 planned Tasks exist");
    expect(printed()).toContain("To finish: atomize generate template:backend-api --parent 7 8 --resume --execute");
  });

  test("after a dry run, also prints the command that includes the partly created Parent Work Items in the same run", () => {
    printReport(
      makeReport({
        dryRun: true,
        results: [
          { parent: { id: "1040", title: "Export", type: "User Story", state: "New" }, success: true, tasksCalculated: [{ title: "A" }], tasksCreated: [] },
          { parent: { id: "1041", title: "Broken", type: "User Story", state: "New" }, success: false, error: "x", tasksCalculated: [], tasksCreated: [] },
        ],
        partlyCreated: [{ parentId: "1031", title: "Login", tasksExisting: 1, tasksPlanned: 3 }],
      }),
      { verbose: false, templateRef: "template:backend-api" },
      true,
    );

    expect(printed()).toContain("To finish: atomize generate template:backend-api --parent 1031 --resume --execute");
    expect(printed()).toContain("To include them in this run: atomize generate template:backend-api --parent 1040 1031 --resume");
  });

  test("lists partly created Parent Work Items even when excludeIfHasTasks skipped every Parent Work Item", () => {
    const code = printReport(
      makeReport({
        parentsProcessed: 0,
        partlyCreated: [{ parentId: "7", title: "Login", tasksExisting: 2, tasksPlanned: 6 }],
      }),
      { verbose: false, templateRef: "template:backend-api" },
      true,
    );

    expect(code).toBe(ExitCode.NoMatch);
    expect(printed()).toContain("Every matching Parent Work Item already has Tasks");
    expect(printed()).toContain("7: Login · 2 of 6 planned Tasks exist");
    expect(printed()).toContain("To finish: atomize generate template:backend-api --parent 7 --resume --execute");
    expect(printed()).not.toContain("Check your template's filter configuration");
  });

  test("shows a resumed Parent's Tasks that exist, will be created, and aren't in the plan", () => {
    printReport(
      makeReport({
        results: [
          {
            parent: { id: "1", title: "Parent Work Item", type: "User Story", state: "New" },
            success: true,
            tasksCalculated: [{ title: "Build", estimation: 5, estimationPercent: 50 }],
            tasksCreated: [],
            resume: {
              existing: [{ title: "Design", workItemId: "E1" }],
              notInPlan: [{ title: "Spike", workItemId: "E9" }],
              complete: false,
            },
          },
        ] as unknown as AtomizationReport["results"],
      }),
      { verbose: false },
      true,
    );

    expect(printed()).toContain("exists       Design (E1)");
    expect(printed()).toContain("will create  Build");
    expect(printed()).toContain("not in plan  Spike (E9)");
  });

  test("says when a resumed Parent Work Item was already complete", () => {
    printReport(
      makeReport({
        results: [
          {
            parent: { id: "1", title: "Parent Work Item", type: "User Story", state: "New" },
            success: true,
            tasksCalculated: [],
            tasksCreated: [],
            resume: { existing: [{ title: "Design", workItemId: "E1" }], notInPlan: [], complete: true },
          },
        ],
      }),
      { verbose: false },
      false,
    );

    expect(printed()).toContain("Already complete: every planned Task exists");
  });

  const noDrift = { estimate: [], missing: [], notInPlan: [], otherTemplates: [] };
  const parentWith = (id: string, planDrift: object) => ({
    parent: { id, title: `Parent ${id}`, type: "User Story", state: "New" },
    success: true,
    tasksCalculated: [],
    tasksCreated: [],
    planDrift: { ...noDrift, ...planDrift },
  });

  test("groups Plan Drift by Parent Work Item and kind, and points missing Tasks to Resume", () => {
    printReport(
      makeReport({
        dryRun: true,
        parentsWithDrift: 2,
        results: [
          parentWith("1", {
            missing: [{ title: "Test" }],
            notInPlan: [{ title: "Spike", workItemId: "E9" }],
            otherTemplates: ["template:frontend"],
          }),
          parentWith("2", {}),
          parentWith("3", {
            estimate: [{ title: "Build", workItemId: "E3", current: 3, planned: 8 }],
            estimateUnit: "hours",
            revision: { current: "2.0", recorded: ["1.0", null] },
          }),
        ] as unknown as AtomizationReport["results"],
      }),
      { verbose: false, templateRef: "template:backend-api" },
      true,
    );

    expect(printed()).toContain("Plan Drift:");
    expect(printed()).toContain("2 Parent Work Items have Plan Drift");
    expect(printed()).toContain("1: Parent 1");
    expect(printed()).toContain("Missing:\n      - Test");
    expect(printed()).toContain("Not in plan:\n      - Spike (E9)");
    expect(printed()).toContain("Made by template:frontend (not compared)");
    expect(printed()).toContain("Build (E3): 3 hours now, 8 hours planned");
    expect(printed()).toContain("Revision: Tasks from 1.0, an unrecorded Revision; the Template is at 2.0");
    expect(printed()).toContain("No Plan Drift: 2");
    expect(printed()).toContain("To add missing Tasks: atomize generate template:backend-api --parent 1 --resume --execute");
  });

  test("shows the Plan Drift of Parent Work Items excludeIfHasTasks skipped when it skipped them all", () => {
    printReport(
      makeReport({
        parentsProcessed: 0,
        dryRun: true,
        parentsWithDrift: 1,
        skippedPlanDrift: [{ parentId: "7", title: "Login", planDrift: { ...noDrift, missing: [{ title: "Test" }] } }],
      }),
      { verbose: false, templateRef: "template:backend-api" },
      true,
    );

    expect(printed()).toContain("Every matching Parent Work Item already has Tasks");
    expect(printed()).toContain("7: Login");
    expect(printed()).toContain("- Test");
    expect(printed()).toContain("--parent 7 --resume --execute");
  });

  test("does not list a skipped Parent Work Item as partly created when Plan Drift already lists its missing Tasks", () => {
    const report = makeReport({
      parentsProcessed: 0,
      dryRun: true,
      parentsWithDrift: 1,
      partlyCreated: [{ parentId: "7", title: "Login", tasksExisting: 2, tasksPlanned: 3 }],
      skippedPlanDrift: [{ parentId: "7", title: "Login", planDrift: { ...noDrift, missing: [{ title: "Test" }] } }],
    });

    printReport(report, { verbose: false, templateRef: "template:backend-api" }, true);

    expect(printed()).not.toContain("Partly created");
    expect(printed().split("--parent 7 --resume --execute")).toHaveLength(2);
  });

  test("--quiet, which prints no Plan Drift, still lists the partly created Parent Work Item", () => {
    const report = makeReport({
      parentsProcessed: 0,
      dryRun: true,
      partlyCreated: [{ parentId: "7", title: "Login", tasksExisting: 2, tasksPlanned: 3 }],
      skippedPlanDrift: [{ parentId: "7", title: "Login", planDrift: { ...noDrift, missing: [{ title: "Test" }] } }],
    });

    printReport(report, { verbose: false, quiet: true, templateRef: "template:backend-api" }, true);

    expect(printed()).toContain("Partly created");
  });

  test("a Resume lists as not in plan only the children Plan Drift does not cover", () => {
    const result = {
      ...parentWith("1", { notInPlan: [{ title: "Spike", workItemId: "E9" }], coveredNotInPlan: ["E9", "E10"] }),
      resume: {
        existing: [],
        complete: false,
        notInPlan: [{ title: "Spike", workItemId: "E9" }, { title: "Theirs", workItemId: "E10" }, { title: "Mine", workItemId: "E11" }],
      },
    };

    printReport(makeReport({ dryRun: true, results: [result] as unknown as AtomizationReport["results"] }), { verbose: false }, true);

    expect(printed()).toContain("not in plan  Mine (E11)");
    expect(printed()).not.toContain("not in plan  Spike");
    expect(printed()).not.toContain("Theirs");
  });

  test("says why an Unresolvable Parent Estimate left Plan Drift uncompared", () => {
    printReport(
      makeReport({
        dryRun: true,
        results: [
          parentWith("1", { unresolvedEstimate: { action: "skip", reason: "No estimate" } }),
        ] as unknown as AtomizationReport["results"],
      }),
      { verbose: false },
      true,
    );

    expect(printed()).toContain("No estimate; Tasks not compared");
    expect(printed()).not.toContain("No Plan Drift");
  });
});

describe("reportExitCode for a stopped run", () => {
  test("is Stopped (4) when the run was cancelled or timed out, even with failed Parent Work Items", () => {
    const stopped = { reason: "cancelled" as const, message: "The run was cancelled.", parentsNotStarted: [] };
    expect(ExitCode.Stopped).toBe(4);
    expect(reportExitCode(makeReport({ stopped }))).toBe(ExitCode.Stopped);
    expect(reportExitCode(makeReport({ stopped, parentsFailed: 1 }))).toBe(ExitCode.Stopped);
  });
});
