import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findTemplateFilesNamed } from "@/cli/commands/resume-template-files";

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("findTemplateFilesNamed", () => {
  test("matches by name in the given folders only, not recursively, ignoring unreadable files", async () => {
    dir = await mkdtemp(join(tmpdir(), "atomize-find-"));
    const project = join(dir, "project");
    await mkdir(join(dir, "nested"), { recursive: true });
    await mkdir(project);
    await writeFile(join(dir, "checkout.atomize.yaml"), "name: Checkout\n");
    await writeFile(join(dir, "other.yaml"), "name: Other\n");
    await writeFile(join(dir, "broken.yaml"), ": : :\n\t- [");
    await writeFile(join(dir, "notes.txt"), "name: Checkout\n");
    await writeFile(join(dir, "nested", "deep.yaml"), "name: Checkout\n");
    await writeFile(join(project, "again.yml"), "name: Checkout\n");
    const found = await findTemplateFilesNamed("Checkout", [dir, project], dir);
    expect(found).toEqual(["./checkout.atomize.yaml", join("project", "again.yml")]);
  });
});
