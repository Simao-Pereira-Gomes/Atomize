import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../../src/cli/index.ts");
const CLI_DIR = join(import.meta.dir, "../..");

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "atomize-auth-add-command-"));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function authAdd(args: string[]) {
  const proc = Bun.spawn(["bun", "run", CLI, "auth", "add", ...args, "--pat-stdin", "--insecure-storage"], {
    cwd: CLI_DIR,
    // HOME is what POSIX reads; Windows reads USERPROFILE. Set both so the child never touches the real home.
    env: { ...process.env, HOME: home, USERPROFILE: home, ATOMIZE_PROFILE: "", ATOMIZE_PAT: "" },
    stdin: new TextEncoder().encode("fake-pat\n"),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

// Only rejection paths run here: they fail before any token is stored, so the real OS keychain
// (which ignores HOME) is never written to.
describe("auth add without a terminal", () => {
  test("fails naming --team and saves nothing", async () => {
    const result = await authAdd(["t1", "--org-url", "https://dev.azure.com/o", "--project", "P"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Missing required option: --team");
    expect(existsSync(join(home, ".atomize", "connections.json"))).toBe(false);
  });

  test("names every missing option", async () => {
    const result = await authAdd(["t1"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--org-url, --project, --team");
    expect(await readdir(join(home, ".atomize")).catch(() => [])).not.toContain("connections.json");
  });
});
