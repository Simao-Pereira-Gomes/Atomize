import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Bun's homedir() ignores runtime changes to HOME, so the Atomize directory is redirected here.
let atomizeDir = "";

mock.module("@config/atomize-paths", () => ({
  getAtomizeDir: () => atomizeDir,
  ensureAtomizeDir: async () => {
    await mkdir(atomizeDir, { recursive: true });
  },
}));

import { saveProfile } from "@config/connections.config";
import { resolveConnectionPlatform } from "@config/profile-resolver";
import { promptMissingArgs } from "@/cli/commands/generate.command";

const VARIABLES = [
  "ATOMIZE_PROFILE",
  "ATOMIZE_PAT",
  "ATOMIZE_ORG_URL",
  "ATOMIZE_PROJECT",
  "ATOMIZE_TEAM",
  "CI",
] as const;

const saved: Record<string, string | undefined> = {};
let root: string;
let ttyBefore: boolean | undefined;

beforeEach(async () => {
  for (const name of VARIABLES) saved[name] = process.env[name];
  for (const name of VARIABLES) delete process.env[name];
  root = await mkdtemp(join(tmpdir(), "atomize-generate-platform-"));
  atomizeDir = join(root, ".atomize");
  // A terminal session, so a picker would be shown (and hang the test) unless it is skipped.
  ttyBefore = process.stdout.isTTY;
  process.stdout.isTTY = true;
});

afterEach(async () => {
  process.stdout.isTTY = ttyBefore as boolean;
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  await rm(root, { recursive: true, force: true });
});

function setEnvironmentConnection(): void {
  process.env.ATOMIZE_PAT = "not-a-real-token";
  process.env.ATOMIZE_ORG_URL = "https://dev.azure.com/example";
  process.env.ATOMIZE_PROJECT = "Project";
  process.env.ATOMIZE_TEAM = "Team";
}

async function seedProfile(name: string, platform: "azure-devops" | "github-models"): Promise<void> {
  const base = {
    name,
    token: { strategy: "keyfile", iv: "", authTag: "", ciphertext: "" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  await saveProfile(
    (platform === "azure-devops"
      ? { ...base, platform, organizationUrl: "https://dev.azure.com/x", project: "P", team: "T" }
      : { ...base, platform }) as never,
  );
}

describe("generate takes the platform from the connection", () => {
  test("a complete ATOMIZE_* group skips the picker", async () => {
    setEnvironmentConnection();
    const answers = await promptMissingArgs("template:x", { platform: undefined, execute: false });
    expect(answers.platform).toBe("azure-devops");
  });

  test("--platform still wins over the connection", async () => {
    setEnvironmentConnection();
    const answers = await promptMissingArgs("template:x", { platform: "mock", execute: false });
    expect(answers.platform).toBe("mock");
  });

  test("--profile naming an Azure DevOps profile skips the picker", async () => {
    await seedProfile("work", "azure-devops");
    const answers = await promptMissingArgs("template:x", { platform: undefined, execute: false, profile: "work" });
    expect(answers.platform).toBe("azure-devops");
  });

  test("ATOMIZE_PROFILE skips the picker", async () => {
    await seedProfile("work", "azure-devops");
    process.env.ATOMIZE_PROFILE = "work";
    expect(await resolveConnectionPlatform()).toBe("azure-devops");
  });

  test("a profile for another platform names no generate platform", async () => {
    await seedProfile("ai", "github-models");
    expect(await resolveConnectionPlatform("ai")).toBeUndefined();
  });

  test("an unknown profile names no platform (the run reports it)", async () => {
    expect(await resolveConnectionPlatform("missing")).toBeUndefined();
  });

  test("a saved default profile alone is not a connection", async () => {
    await seedProfile("work", "azure-devops");
    expect(await resolveConnectionPlatform()).toBeUndefined();
  });

  test("an incomplete ATOMIZE_* group is not a connection", async () => {
    process.env.ATOMIZE_PAT = "x";
    process.env.ATOMIZE_ORG_URL = "https://dev.azure.com/example";
    expect(await resolveConnectionPlatform()).toBeUndefined();
  });

  test("a Resume with no Template takes the platform from an ATOMIZE_* connection", async () => {
    setEnvironmentConnection();
    const answers = await promptMissingArgs(undefined, { platform: undefined, execute: false, templateOptional: true });
    expect(answers.templatePath).toBeUndefined();
    expect(answers.platform).toBe("azure-devops");
  });

  test("a Resume with no Template takes the platform from a saved profile named with --profile", async () => {
    await seedProfile("work", "azure-devops");
    const answers = await promptMissingArgs(undefined, { platform: undefined, execute: false, profile: "work", templateOptional: true });
    expect(answers.templatePath).toBeUndefined();
    expect(answers.platform).toBe("azure-devops");
  });

  test("--json takes the default platform instead of asking, so stdout stays JSON", async () => {
    const answers = await promptMissingArgs("template:x", { platform: undefined, execute: false, machineOutput: true });
    expect(answers.platform).toBe("azure-devops");
  });
});
