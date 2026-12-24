import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Atomizer } from "@sppg2001/atomize-core/core/atomizer";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import { supportsUndo } from "@sppg2001/atomize-core/platforms/interfaces/undo-platform";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { connectUndoPlatform } from "@/cli/commands/undo.command";
import { runUndoApplication, type UndoCommandOptions } from "@/cli/commands/undo-application";
import { ExitCode } from "@/cli/utilities/exit-codes";

const template: TaskTemplate = {
  version: "1.0",
  name: "Backend API",
  filter: { workItemTypes: ["User Story"] },
  tasks: [
    { title: "Design", estimationPercent: 50 },
    { title: "Build", estimationPercent: 50 },
  ],
};

describe("atomize undo", () => {
  let platform: MockPlatformAdapter;
  let runId: string;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
    runId = (await new Atomizer(platform).atomize(template, { parentIds: ["STORY-001"] })).runId as string;
  });

  async function undo(options: Partial<UndoCommandOptions>, session: { isTTYSession?: boolean; confirm?: boolean; signal?: AbortSignal } = {}) {
    const lines: string[] = [];
    const errLines: string[] = [];
    const confirms: string[] = [];
    const outcome = await runUndoApplication({
      options: { json: false, execute: false, ...options },
      platform,
      isTTYSession: session.isTTYSession ?? true,
      prompts: { confirm: async ({ message }: { message: string }) => (confirms.push(message), session.confirm ?? true) } as never,
      print: (line) => lines.push(line),
      printErr: (line) => errLines.push(line),
      ...(session.signal ? { signal: session.signal } : {}),
    });
    return { ...outcome, text: lines.join("\n"), errText: errLines.join("\n"), confirms };
  }

  test("lists your recent runs, as JSON too", async () => {
    const human = await undo({});
    expect(human.exitCode).toBe(ExitCode.Success);
    expect(human.text).toContain(runId);
    expect(human.text).toContain("Backend API");

    const json = JSON.parse((await undo({ json: true })).text);
    expect(json).toEqual([expect.objectContaining({ runId, taskCount: 2, parentIds: ["STORY-001"] })]);
  });

  test("a platform error from listing runs is printed on stderr, stdout stays clean, exit code is a failure", async () => {
    platform.listTasksCreatedSince = async () => {
      throw new Error("Failed to list the Tasks you created: WIQL rejected the date");
    };
    for (const json of [false, true]) {
      const result = await undo({ json });
      expect(result.exitCode).toBe(ExitCode.Failure);
      expect(result.errText).toBe("Error: Failed to list the Tasks you created: WIQL rejected the date");
      expect(result.text).toBe("");
    }
  });

  test("a platform error while planning or removing is printed on stderr too", async () => {
    platform.getTaskRevisions = async () => {
      throw new Error("history unavailable");
    };
    const plan = await undo({ run: runId });
    expect(plan.exitCode).toBe(ExitCode.Failure);
    expect(plan.errText).toContain("Error: history unavailable");
  });

  test("--run alone is a dry run: it prints the plan and removes nothing", async () => {
    const [design] = await platform.getChildren("STORY-001");
    await platform.editTaskAs("colleague@example.com", design?.id as string, { state: "Active" });

    const result = await undo({ run: runId });

    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.text).toContain("Would remove 1");
    expect(result.text).toContain("colleague@example.com");
    expect(result.confirms).toEqual([]);
    expect(await platform.getChildren("STORY-001")).toHaveLength(2);
  });

  test("--execute removes after confirmation and reports the result", async () => {
    const result = await undo({ run: runId, execute: true });
    expect(result.confirms).toHaveLength(1);
    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.counts).toEqual({ removedCount: 2, keptCount: 0, failedCount: 0 });
    expect(await platform.getChildren("STORY-001")).toEqual([]);
  });

  test("declining the confirmation removes nothing", async () => {
    const result = await undo({ run: runId, execute: true }, { confirm: false });
    expect(result.exitCode).toBe(ExitCode.Success);
    expect(result.cancelled).toBe(true);
    expect(await platform.getChildren("STORY-001")).toHaveLength(2);
  });

  test("--json with the interactive prompt shows the plan on stderr and keeps stdout pure JSON", async () => {
    const result = await undo({ run: runId, execute: true, json: true });
    expect(result.errText).toContain("Would remove 2 Tasks");
    expect(result.confirms).toHaveLength(1);
    expect(() => JSON.parse(result.text)).not.toThrow();
    expect(result.text).not.toContain("Would remove");
  });

  test("an interrupted execute exits Stopped, even when every delete had already started", async () => {
    const controller = new AbortController();
    const original = platform.deleteTaskToRecycleBin.bind(platform);
    platform.deleteTaskToRecycleBin = async (id) => {
      controller.abort();
      await original(id);
    };
    const result = await undo({ run: runId, execute: true, autoApprove: true }, { isTTYSession: false, signal: controller.signal });
    expect(result.exitCode).toBe(ExitCode.Stopped);
  });

  test("non-interactive --execute needs --auto-approve", async () => {
    const refused = await undo({ run: runId, execute: true }, { isTTYSession: false });
    expect(refused.exitCode).toBe(ExitCode.Failure);
    expect(refused.text).toContain("--auto-approve");
    expect(await platform.getChildren("STORY-001")).toHaveLength(2);

    const approved = await undo({ run: runId, execute: true, autoApprove: true }, { isTTYSession: false });
    expect(approved.exitCode).toBe(ExitCode.Success);
    expect(approved.confirms).toEqual([]);
    expect(await platform.getChildren("STORY-001")).toEqual([]);
  });

  test("the exit code is non-zero when any delete failed, and --output writes the JSON result", async () => {
    const original = platform.deleteTaskToRecycleBin.bind(platform);
    let first = true;
    platform.deleteTaskToRecycleBin = async (id) => {
      if (first) {
        first = false;
        throw new Error("denied");
      }
      await original(id);
    };
    const dir = mkdtempSync(join(tmpdir(), "atomize-undo-"));
    try {
      const file = join(dir, "result.json");
      const result = await undo({ run: runId, execute: true, json: true, output: file, autoApprove: true }, { isTTYSession: false });
      expect(result.exitCode).toBe(ExitCode.Failure);
      const written = JSON.parse(readFileSync(file, "utf8"));
      expect(written.failed).toEqual([expect.objectContaining({ error: "denied" })]);
      expect(written.removed).toHaveLength(1);
      expect(JSON.parse(result.text)).toEqual(written);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an unknown run is NoMatch; --execute without --run, and a bad --since, are refused", async () => {
    expect((await undo({ run: "00000000" })).exitCode).toBe(ExitCode.NoMatch);
    expect((await undo({ execute: true })).exitCode).toBe(ExitCode.Failure);
    expect((await undo({ since: "not-a-date" })).exitCode).toBe(ExitCode.Failure);
  });

  test("--since reaches back past the 30-day window", async () => {
    for (const task of await platform.getChildren("STORY-001")) platform.backdateTask(task.id, new Date(Date.now() - 45 * 86_400_000));
    expect((await undo({ json: true })).text).toBe("[]");
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
    expect(JSON.parse((await undo({ json: true, since })).text)).toHaveLength(1);
  });
});

describe("atomize undo --platform mock", () => {
  test("connects to the Mock adapter, which supports Undo, without a saved profile", async () => {
    const platform = await connectUndoPlatform({ json: false, execute: false, platform: "mock" }, {} as never);
    expect(supportsUndo(platform)).toBe(true);
  });
});
