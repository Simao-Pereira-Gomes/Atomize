import { describe, expect, test } from "bun:test";
import { convertWorkItem } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/work-item-mapper";

function parentWith(fields: Record<string, unknown>) {
  return convertWorkItem({ id: 1, fields: { "System.Title": "S", "System.WorkItemType": "User Story", ...fields } });
}

describe("convertWorkItem Parent Estimate fallback chain", () => {
  test("reads StoryPoints on Agile User Stories", () => {
    expect(parentWith({ "Microsoft.VSTS.Scheduling.StoryPoints": 5 }).estimation).toBe(5);
  });

  test("reads Effort on Scrum Product Backlog Items", () => {
    expect(parentWith({ "Microsoft.VSTS.Scheduling.Effort": 8 }).estimation).toBe(8);
  });

  test("reads Size on CMMI Requirements", () => {
    expect(parentWith({ "Microsoft.VSTS.Scheduling.Size": 13 }).estimation).toBe(13);
  });

  test("falls back to OriginalEstimate, as on Tasks", () => {
    expect(parentWith({ "Microsoft.VSTS.Scheduling.OriginalEstimate": 6 }).estimation).toBe(6);
  });

  test("prefers the earliest field in the chain", () => {
    const parent = parentWith({
      "Microsoft.VSTS.Scheduling.StoryPoints": 3,
      "Microsoft.VSTS.Scheduling.Effort": 8,
      "Microsoft.VSTS.Scheduling.OriginalEstimate": 20,
    });
    expect(parent.estimation).toBe(3);
  });

  test("treats a zero StoryPoints as missing, as before", () => {
    const parent = parentWith({
      "Microsoft.VSTS.Scheduling.StoryPoints": 0,
      "Microsoft.VSTS.Scheduling.OriginalEstimate": 4,
    });
    expect(parent.estimation).toBe(4);
  });

  test("leaves the estimation undefined when no chain field has a value", () => {
    expect(parentWith({}).estimation).toBeUndefined();
  });
});

describe("convertWorkItem Parent Work Item url", () => {
  test("uses the html link Azure DevOps returned", () => {
    const parent = convertWorkItem(
      { id: 7, fields: { "System.TeamProject": "My Project" }, _links: { html: { href: "https://dev.azure.com/org/link/7" } } },
      "https://dev.azure.com/org",
    );
    expect(parent.url).toBe("https://dev.azure.com/org/link/7");
  });

  test("builds the edit link from the organization and the Parent's project when there are no _links", () => {
    const parent = convertWorkItem({ id: 7, fields: { "System.TeamProject": "My Project" } }, "https://dev.azure.com/org/");
    expect(parent.url).toBe("https://dev.azure.com/org/My%20Project/_workitems/edit/7");
  });

  test("has no url without _links or an organization", () => {
    expect(convertWorkItem({ id: 7, fields: { "System.TeamProject": "P" } }).url).toBeUndefined();
  });
});
