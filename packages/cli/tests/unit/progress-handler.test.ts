import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ProgressEvent } from "@sppg2001/atomize-core/core/atomizer";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";
import { createProgressHandler, progressBarSize } from "@/cli/orchestrator/atomize-orchestrator";

function makeParent(id: string, title = `Parent Work Item ${id}`): WorkItem {
  return { id, title } as WorkItem;
}

function makeHandlerFixtures() {
  const querySpinner = { message: mock(), stop: mock() };
  const mockProgressBar = { start: mock(), advance: mock(), stop: mock() };
  const parentProgressRef: {
    current: typeof mockProgressBar | undefined;
  } = { current: undefined };
  const print = mock<(msg: string) => void>();
  const logSuccess = mock<(msg: string) => void>();
  const logError = mock<(msg: string) => void>();
  const makeProgress = mock(() => mockProgressBar);

  return {
    querySpinner,
    mockProgressBar,
    parentProgressRef,
    print,
    logSuccess,
    logError,
    makeProgress,
  };
}

describe("createProgressHandler — TTY mode", () => {
  let f: ReturnType<typeof makeHandlerFixtures>;
  let handler: (event: ProgressEvent) => void;

  beforeEach(() => {
    f = makeHandlerFixtures();
    handler = createProgressHandler(
      true,
      f.querySpinner,
      f.parentProgressRef,
      f.print,
      f.logSuccess,
      f.logError,
      f.makeProgress,
    );
  });

  test("query_start: updates the spinner message, does not print", () => {
    handler({ type: "query_start" });
    expect(f.querySpinner.message).toHaveBeenCalledWith(
      "Querying work items...",
    );
    expect(f.print).not.toHaveBeenCalled();
  });

  test("query_complete: stops spinner, creates and starts progress bar", () => {
    handler({ type: "query_complete", totalParents: 5 });

    expect(f.querySpinner.stop).toHaveBeenCalledWith("Found 5 Parent Work Items");
    expect(f.makeProgress).toHaveBeenCalledWith(5);
    expect(f.mockProgressBar.start).toHaveBeenCalledWith(
      "Processing Parent Work Items (0/5)",
    );
    expect(f.parentProgressRef.current).toBe(f.mockProgressBar);
    expect(f.print).not.toHaveBeenCalled();
  });

  test("query_complete: falls back to max=1 when totalParents is undefined", () => {
    handler({ type: "query_complete", totalParents: undefined });
    expect(f.makeProgress).toHaveBeenCalledWith(1);
  });

  test("parent_start: does nothing in TTY mode (spinner handles state)", () => {
    handler({
      type: "parent_start",
      parentIndex: 0,
      totalParents: 3,
      parent: makeParent("US-1"),
    });
    expect(f.print).not.toHaveBeenCalled();
    expect(f.logSuccess).not.toHaveBeenCalled();
    expect(f.logError).not.toHaveBeenCalled();
  });

  test("parent_complete: calls logSuccess and advances the progress bar", () => {
    f.parentProgressRef.current = f.mockProgressBar;

    handler({
      type: "parent_complete",
      completedParents: 1,
      totalParents: 3,
      parent: makeParent("US-1", "My Parent Work Item"),
    });

    expect(f.logSuccess).toHaveBeenCalledWith("[1/3] US-1: My Parent Work Item");
    expect(f.mockProgressBar.advance).toHaveBeenCalledWith(1, "1/3 Parent Work Items");
    expect(f.print).not.toHaveBeenCalled();
  });

  test("task_created: shows the running Parent Work Item and Task counts", () => {
    f.parentProgressRef.current = f.mockProgressBar;

    handler({ type: "task_created", completedParents: 1, totalParents: 5, tasksCreated: 7 });

    expect(f.mockProgressBar.advance).toHaveBeenCalledWith(0, "1/5 Parent Work Items · 7 tasks");
  });

  test("task_created: never shows undefined when an event has no counts", () => {
    f.parentProgressRef.current = f.mockProgressBar;

    handler({ type: "task_created", totalParents: 5 });

    expect(f.mockProgressBar.advance).toHaveBeenCalledWith(0, "0/5 Parent Work Items · 0 tasks");
  });

  test("parent_complete: falls back to print when no progress bar exists yet", () => {
    handler({
      type: "parent_complete",
      completedParents: 1,
      totalParents: 3,
      parent: makeParent("US-1", "My Parent Work Item"),
    });

    expect(f.print).toHaveBeenCalledWith("✓ [1/3] US-1: My Parent Work Item");
    expect(f.logSuccess).not.toHaveBeenCalled();
  });

  test("parent_error: calls logError and advances the progress bar", () => {
    f.parentProgressRef.current = f.mockProgressBar;

    handler({
      type: "parent_error",
      completedParents: 2,
      totalParents: 3,
      parent: makeParent("US-2"),
      error: "connection timeout",
    });

    expect(f.logError).toHaveBeenCalledWith("[2/3] US-2: connection timeout");
    expect(f.mockProgressBar.advance).toHaveBeenCalledWith(1, "2/3 Parent Work Items");
    expect(f.print).not.toHaveBeenCalled();
  });

  test("parent_error: falls back to print when no progress bar exists yet", () => {
    handler({
      type: "parent_error",
      completedParents: 1,
      totalParents: 3,
      parent: makeParent("US-1"),
      error: "not found",
    });

    expect(f.print).toHaveBeenCalledWith("✗ [1/3] US-1: not found");
    expect(f.logError).not.toHaveBeenCalled();
  });
});

describe("createProgressHandler — non-TTY mode", () => {
  let f: ReturnType<typeof makeHandlerFixtures>;
  let handler: (event: ProgressEvent) => void;

  beforeEach(() => {
    f = makeHandlerFixtures();
    handler = createProgressHandler(
      false,
      f.querySpinner,
      f.parentProgressRef,
      f.print,
      f.logSuccess,
      f.logError,
      f.makeProgress,
    );
  });

  test("query_start: does nothing (no spinner in non-TTY)", () => {
    handler({ type: "query_start" });
    expect(f.querySpinner.message).not.toHaveBeenCalled();
    expect(f.print).not.toHaveBeenCalled();
  });

  test("query_complete: prints parent count, never touches spinner or progress bar", () => {
    handler({ type: "query_complete", totalParents: 7 });

    expect(f.print).toHaveBeenCalledWith("Found 7 Parent Work Items");
    expect(f.querySpinner.stop).not.toHaveBeenCalled();
    expect(f.makeProgress).not.toHaveBeenCalled();
  });

  test("parent_start: prints a numbered processing line", () => {
    handler({
      type: "parent_start",
      parentIndex: 0,
      totalParents: 3,
      parent: makeParent("US-1"),
    });

    expect(f.print).toHaveBeenCalledWith("Processing 1/3: US-1...");
  });

  test("parent_start: treats undefined parentIndex as 0", () => {
    handler({
      type: "parent_start",
      parentIndex: undefined,
      totalParents: 5,
      parent: makeParent("US-1"),
    });

    expect(f.print).toHaveBeenCalledWith("Processing 1/5: US-1...");
  });

  test("parent_complete: prints a ✓ line, never calls logSuccess", () => {
    handler({
      type: "parent_complete",
      completedParents: 2,
      totalParents: 3,
      parent: makeParent("US-2", "Parent Work Item Two"),
    });

    expect(f.print).toHaveBeenCalledWith("✓ [2/3] US-2: Parent Work Item Two");
    expect(f.logSuccess).not.toHaveBeenCalled();
    expect(f.mockProgressBar.advance).not.toHaveBeenCalled();
  });

  test("parent_error: prints a ✗ line, never calls logError", () => {
    handler({
      type: "parent_error",
      completedParents: 1,
      totalParents: 3,
      parent: makeParent("US-1"),
      error: "access denied",
    });

    expect(f.print).toHaveBeenCalledWith("✗ [1/3] US-1: access denied");
    expect(f.logError).not.toHaveBeenCalled();
    expect(f.mockProgressBar.advance).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Event sequencing — progress bar state flows correctly across events
// ---------------------------------------------------------------------------
describe("createProgressHandler — event sequencing", () => {
  test("query_complete populates parentProgressRef so parent_complete can use it", () => {
    const f = makeHandlerFixtures();
    const handler = createProgressHandler(
      true,
      f.querySpinner,
      f.parentProgressRef,
      f.print,
      f.logSuccess,
      f.logError,
      f.makeProgress,
    );

    handler({ type: "query_complete", totalParents: 2 });
    handler({
      type: "parent_complete",
      completedParents: 1,
      totalParents: 2,
      parent: makeParent("US-1", "First"),
    });
    handler({
      type: "parent_complete",
      completedParents: 2,
      totalParents: 2,
      parent: makeParent("US-2", "Second"),
    });

    expect(f.logSuccess).toHaveBeenCalledTimes(2);
    expect(f.mockProgressBar.advance).toHaveBeenCalledTimes(2);
  });

  test("mixed parent_complete and parent_error both advance the progress bar", () => {
    const f = makeHandlerFixtures();
    f.parentProgressRef.current = f.mockProgressBar;
    const handler = createProgressHandler(
      true,
      f.querySpinner,
      f.parentProgressRef,
      f.print,
      f.logSuccess,
      f.logError,
      f.makeProgress,
    );

    handler({
      type: "parent_complete",
      completedParents: 1,
      totalParents: 2,
      parent: makeParent("US-1", "OK"),
    });
    handler({
      type: "parent_error",
      completedParents: 2,
      totalParents: 2,
      parent: makeParent("US-2"),
      error: "failed",
    });

    expect(f.mockProgressBar.advance).toHaveBeenCalledTimes(2);
    expect(f.logSuccess).toHaveBeenCalledTimes(1);
    expect(f.logError).toHaveBeenCalledTimes(1);
  });
});

describe("progressBarSize", () => {
  test("is 30 cells wide when the terminal has room", () => {
    expect(progressBarSize(120, 5)).toBe(30);
  });

  test("shrinks so the whole line fits a narrow terminal, since a wrapped line leaves stale copies behind", () => {
    const size = progressBarSize(60, 5);
    const longestLine = 3 + size + 1 + "5/5 Parent Work Items · 99999 tasks".length;
    expect(longestLine).toBeLessThanOrEqual(60);
  });

  test("never goes below 10 cells", () => {
    expect(progressBarSize(20, 5)).toBe(10);
  });
});
