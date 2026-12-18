import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectToReject } from "../utils/matchers";

// Bun's homedir() ignores runtime changes to HOME, so the Atomize directory is redirected here.
// A run that writes anything under it creates the directory, which the tests below assert against.
let atomizeDir = "";

mock.module("@config/atomize-paths", () => ({
  getAtomizeDir: () => atomizeDir,
  ensureAtomizeDir: async () => {
    await mkdir(atomizeDir, { recursive: true });
  },
}));

import { saveProfile, setDefaultProfile } from "@config/connections.config";
import { encryptWithKeyfile } from "@config/keyfile.service";
import { resolveAzureConfig } from "@config/profile-resolver";

const VARIABLES = [
  "ATOMIZE_PROFILE",
  "ATOMIZE_PAT",
  "ATOMIZE_ORG_URL",
  "ATOMIZE_PROJECT",
  "ATOMIZE_TEAM",
] as const;

const saved: Record<string, string | undefined> = {};
let root: string;

beforeEach(async () => {
  for (const name of VARIABLES) saved[name] = process.env[name];
  for (const name of VARIABLES) delete process.env[name];
  root = await mkdtemp(join(tmpdir(), "atomize-env-connection-"));
  atomizeDir = join(root, ".atomize");
});

afterEach(async () => {
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  await rm(root, { recursive: true, force: true });
});

async function seedDefaultProfile(): Promise<void> {
  const encrypted = await encryptWithKeyfile("saved-profile-token");
  await saveProfile({
    name: "saved",
    platform: "azure-devops",
    organizationUrl: "https://dev.azure.com/savedorg",
    project: "SavedProject",
    team: "SavedTeam",
    token: { strategy: "keyfile", ...encrypted },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await setDefaultProfile("saved");
}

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

  test("writes nothing under the Atomize directory on success", async () => {
    setCompleteGroup();

    await resolveAzureConfig();

    expect(existsSync(atomizeDir)).toBe(false);
  });

  test("writes nothing under the Atomize directory on failure, and names the missing variables", async () => {
    process.env.ATOMIZE_PAT = "pipeline-token";
    process.env.ATOMIZE_ORG_URL = "https://dev.azure.com/pipelineorg";

    await expectToReject(
      resolveAzureConfig(),
      "missing ATOMIZE_PROJECT, ATOMIZE_TEAM",
    );

    expect(existsSync(atomizeDir)).toBe(false);
  });

  test("requires ATOMIZE_TEAM and never falls back to a saved profile", async () => {
    await seedDefaultProfile();
    setCompleteGroup();
    delete process.env.ATOMIZE_TEAM;

    await expectToReject(resolveAzureConfig(), "missing ATOMIZE_TEAM");
  });

  test("a group started by ATOMIZE_PROJECT alone is incomplete, not a fallback", async () => {
    await seedDefaultProfile();
    process.env.ATOMIZE_PROJECT = "OnlyProject";

    await expectToReject(
      resolveAzureConfig(),
      "missing ATOMIZE_PAT, ATOMIZE_ORG_URL, ATOMIZE_TEAM",
    );
  });

  test("a complete group beats the default profile", async () => {
    await seedDefaultProfile();
    setCompleteGroup();

    const config = await resolveAzureConfig();

    expect(config.organizationUrl).toBe("https://dev.azure.com/pipelineorg");
    expect(config.token).toBe("pipeline-token");
  });

  test("trims surrounding whitespace from the variables", async () => {
    setCompleteGroup();
    process.env.ATOMIZE_PROJECT = "  PipelineProject  ";
    process.env.ATOMIZE_TEAM = " PipelineTeam ";

    const config = await resolveAzureConfig();

    expect(config.project).toBe("PipelineProject");
    expect(config.team).toBe("PipelineTeam");
  });

  test("a whitespace-only variable counts as missing", async () => {
    setCompleteGroup();
    process.env.ATOMIZE_TEAM = "   ";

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
