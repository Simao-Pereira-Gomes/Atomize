import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveAzureConfig } from "@config/profile-resolver";
import { expectToReject } from "../utils/matchers";

const VARIABLES = [
  "HOME",
  "ATOMIZE_PROFILE",
  "ATOMIZE_PAT",
  "ATOMIZE_ORG_URL",
  "ATOMIZE_PROJECT",
  "ATOMIZE_TEAM",
] as const;

const saved: Record<string, string | undefined> = {};
let emptyHome: string;

beforeEach(async () => {
  for (const name of VARIABLES) saved[name] = process.env[name];
  for (const name of VARIABLES) delete process.env[name];
  emptyHome = await mkdtemp(join(tmpdir(), "atomize-env-connection-"));
  process.env.HOME = emptyHome;
});

afterEach(async () => {
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  await rm(emptyHome, { recursive: true, force: true });
});

function setCompleteGroup(): void {
  process.env.ATOMIZE_PAT = "pipeline-token";
  process.env.ATOMIZE_ORG_URL = "https://dev.azure.com/pipelineorg";
  process.env.ATOMIZE_PROJECT = "PipelineProject";
  process.env.ATOMIZE_TEAM = "PipelineTeam";
}

describe("Environment Connection", () => {
  test("is built from a complete set of ATOMIZE_* variables", async () => {
    setCompleteGroup();

    const config = await resolveAzureConfig();

    expect(config.type).toBe("azure-devops");
    expect(config.organizationUrl).toBe("https://dev.azure.com/pipelineorg");
    expect(config.project).toBe("PipelineProject");
    expect(config.team).toBe("PipelineTeam");
    expect(config.token).toBe("pipeline-token");
  });

  test("writes nothing under HOME on success", async () => {
    setCompleteGroup();

    await resolveAzureConfig();

    expect(await readdir(emptyHome)).toEqual([]);
  });

  test("writes nothing under HOME on failure, and names the missing variables", async () => {
    process.env.ATOMIZE_PAT = "pipeline-token";
    process.env.ATOMIZE_ORG_URL = "https://dev.azure.com/pipelineorg";

    await expectToReject(
      resolveAzureConfig(),
      "missing ATOMIZE_PROJECT, ATOMIZE_TEAM",
    );

    expect(await readdir(emptyHome)).toEqual([]);
  });

  test("requires ATOMIZE_TEAM and never falls back to a saved profile", async () => {
    setCompleteGroup();
    delete process.env.ATOMIZE_TEAM;

    await expectToReject(resolveAzureConfig(), "missing ATOMIZE_TEAM");
  });

  test("requires ATOMIZE_PAT once the group is started", async () => {
    setCompleteGroup();
    delete process.env.ATOMIZE_PAT;

    await expectToReject(resolveAzureConfig(), "missing ATOMIZE_PAT");
  });

  test("rejects an invalid ATOMIZE_ORG_URL", async () => {
    setCompleteGroup();
    process.env.ATOMIZE_ORG_URL = "not a url";

    await expectToReject(resolveAzureConfig(), "Invalid ATOMIZE_ORG_URL");
  });

  test("ATOMIZE_PAT alone is not an Environment Connection", async () => {
    process.env.ATOMIZE_PAT = "only-a-token";

    await expectToReject(resolveAzureConfig(), "No connection profile configured");
  });

  test("an explicit --profile wins over the environment group", async () => {
    setCompleteGroup();

    await expectToReject(resolveAzureConfig("saved-profile"), 'Profile "saved-profile" not found');
  });

  test("ATOMIZE_PROFILE wins over the environment group", async () => {
    setCompleteGroup();
    process.env.ATOMIZE_PROFILE = "saved-profile";

    await expectToReject(resolveAzureConfig(), 'Profile "saved-profile" not found');
  });
});
