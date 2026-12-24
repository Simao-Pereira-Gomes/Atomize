import { describe, expect, test } from "bun:test";
import { Atomizer } from "../../src/core/atomizer";
import { MockPlatformAdapter } from "../../src/platforms/adapters/mock/mock.adapter";
import { mockUserStories } from "../../src/platforms/adapters/mock/mock-data";
import type { TaskTemplate } from "../../src/templates/schema";
import { runPreview } from "../../src/templates/template-inspector";

const template: TaskTemplate = {
  version: "1.0",
  name: "Parity",
  filter: { workItemTypes: ["User Story"] },
  taskType: "Task",
  estimation: { strategy: "percentage", rounding: "nearest", conversion: { factor: 4 } },
  tasks: [
    { id: "design", title: `Design \${parent.title}`, estimationPercent: 20 },
    { id: "build", title: "Build", estimationPercent: 50, dependsOn: ["design"] },
    { id: "api", title: "API review", estimationPercent: 30, condition: { field: "tags", operator: "contains", value: "api" } },
    { id: "ui", title: "UI review", estimationPercent: 30, condition: { field: "tags", operator: "contains", value: "ui" } },
  ],
};

describe("Mock Preview parity with a dry run on the Mock adapter", () => {
  for (const parent of mockUserStories.filter((candidate) => candidate.type === "User Story").slice(0, 3)) {
    test(`Parent Work Item ${parent.id}: same Tasks, skipped Tasks and estimates`, async () => {
      const platform = new MockPlatformAdapter();
      await platform.authenticate();
      const report = await new Atomizer(platform).atomize(template, { dryRun: true, parentIds: [parent.id] });
      const live = report.results[0];
      if (!live) throw new Error(`the Mock adapter did not return Parent Work Item ${parent.id}`);

      const { children: _children, ...mockParent } = parent;
      const preview = await runPreview(template, JSON.stringify(mockParent));

      expect(preview.tasks.map((task) => [task.title, task.estimation])).toEqual(
        live.tasksCalculated.map((task) => [task.title, task.estimation]),
      );
      expect(preview.skippedTasks.map((task) => task.title)).toEqual((live.tasksSkipped ?? []).map((task) => task.templateTask.title));
      expect(preview.estimationSummary.parentEstimation).toBe(live.estimationSummary?.parentEstimation ?? 0);
      expect(preview.estimateUnit).toBe(live.estimateUnit);
    });
  }
});
