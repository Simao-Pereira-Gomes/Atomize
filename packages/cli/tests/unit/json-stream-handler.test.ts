import { describe, expect, test } from "bun:test";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";
import { createJsonStreamProgressHandler } from "@/cli/orchestrator/atomize-orchestrator";

function makeParent(id: string, title = `Parent Work Item ${id}`): WorkItem {
  return { id, title } as WorkItem;
}

function parseFirst(lines: string[]): unknown {
  expect(lines).toHaveLength(1);
  const [line] = lines;
  if (line === undefined) throw new Error("Expected one JSON stream line.");
  return JSON.parse(line);
}

describe("createJsonStreamProgressHandler — progress events", () => {
  test("parent_start emits a progress envelope", () => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: "parent_start", parentIndex: 0, totalParents: 3, parent: makeParent("US-1") });

    const parsed = parseFirst(lines) as { event: string; data: { type: string; parent: { id: string } } };
    expect(parsed.event).toBe("progress");
    expect(parsed.data.type).toBe("parent_start");
    expect(parsed.data.parent.id).toBe("US-1");
  });

  test("a live run's events carry its run id", () => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: "parent_start", parentIndex: 0, totalParents: 1, parent: makeParent("US-1"), runId: "7f3a9c1e" });

    const parsed = parseFirst(lines) as { data: { runId: string } };
    expect(parsed.data.runId).toBe("7f3a9c1e");
  });

  test("parent_complete emits a progress envelope", () => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: "parent_complete", completedParents: 1, totalParents: 2, parent: makeParent("US-2", "Done") });

    const parsed = parseFirst(lines) as { event: string; data: { type: string; completedParents: number } };
    expect(parsed.event).toBe("progress");
    expect(parsed.data.type).toBe("parent_complete");
    expect(parsed.data.completedParents).toBe(1);
  });

  test("parent_error emits a progress envelope", () => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: "parent_error", completedParents: 1, totalParents: 2, parent: makeParent("US-3"), error: "connection timeout" });

    const parsed = parseFirst(lines) as { event: string; data: { type: string; error: string } };
    expect(parsed.event).toBe("progress");
    expect(parsed.data.type).toBe("parent_error");
    expect(parsed.data.error).toBe("connection timeout");
  });

  test("task_created emits a progress envelope", () => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: "task_created", tasksCreated: 3, completedParents: 0, totalParents: 1 });

    const parsed = parseFirst(lines) as { event: string; data: { type: string; tasksCreated: number } };
    expect(parsed.event).toBe("progress");
    expect(parsed.data.type).toBe("task_created");
    expect(parsed.data.tasksCreated).toBe(3);
  });
});

describe("createJsonStreamProgressHandler — suppressed events", () => {
  test.each([
    "query_start",
    "query_complete",
  ] as const)("%s produces no output", (eventType) => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: eventType, totalParents: 2, tasksCreated: 1 });

    expect(lines).toHaveLength(0);
  });

  test("each emitted line is valid JSON", () => {
    const lines: string[] = [];
    const handler = createJsonStreamProgressHandler((line) => lines.push(line));

    handler({ type: "parent_start", parentIndex: 0, totalParents: 1, parent: makeParent("US-1") });
    handler({ type: "parent_complete", completedParents: 1, totalParents: 1, parent: makeParent("US-1") });

    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });
});
