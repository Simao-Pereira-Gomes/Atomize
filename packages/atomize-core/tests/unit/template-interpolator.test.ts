import { describe, expect, test } from "bun:test";
import { interpolateValue } from "@sppg2001/atomize-core/core/template-interpolator";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";

const workItem: WorkItem = {
  id: "42",
  title: "Login",
  description: "Sign in with SSO",
  type: "User Story",
  state: "New",
  customFields: { "Custom.Tier": "Gold" },
};

describe("interpolateValue", () => {
  test.each(["parent", "story"])("resolves %s.* variables against the Parent Work Item", (name) => {
    const template = `\${${name}.id} \${${name}.title}: \${${name}.description} [{{ ${name}.customFields['Custom.Tier'] }}]`;

    expect(interpolateValue(template, workItem)).toBe("42 Login: Sign in with SSO [Gold]");
  });

  test.each(["parent", "story"])("reports a custom field missing from %s", (name) => {
    const missing: string[] = [];

    const value = interpolateValue(`<{{ ${name}.customFields['Custom.Absent'] }}>`, workItem, (field) => missing.push(field));

    expect(value).toBe("<>");
    expect(missing).toEqual(["Custom.Absent"]);
  });
});
