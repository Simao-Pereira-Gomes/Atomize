import { describe, expect, test } from "bun:test";
import { getNonInteractiveLiveExecutionError, resumeCommand } from "@/cli/commands/generate.command";
import {
  type GenerateCommandApplicationDeps,
  type GenerateCommandOptions,
  runGenerateCommandApplication,
} from "@/cli/commands/generate-application";
import { ExitError } from "@/cli/utilities/exit-codes";

const baseOptions: GenerateCommandOptions = {
  platform: "mock",
  execute: false,
  continueOnError: false,
  parentConcurrency: "1",
  taskConcurrency: "1",
  dependencyConcurrency: "1",
  verbose: false,
  includeSensitiveReportData: false,
  resume: true,
  parent: ["1", "2"],
};

function authRequiringPlatform() {
  const calls: string[] = [];
  let authenticated = false;
  return {
    calls,
    authenticate: async () => {
      calls.push("authenticate");
      authenticated = true;
    },
    getPlatformMetadata: () => ({ name: "Fake", version: "1" }),
    queryWorkItems: async () => {
      if (!authenticated) throw new Error("Not authenticated. Call authenticate() first.");
      calls.push("query");
      return [];
    },
  };
}

async function run(
  templateArg: string | undefined,
  recorded: { ok: true; ref: string } | { ok: false; message: string; fileTemplateName?: string },
  platformFake: ReturnType<typeof authRequiringPlatform> = authRequiringPlatform(),
  session: { tty?: boolean; quiet?: boolean; autoApprove?: boolean; parent?: string[]; platform?: string; answer?: boolean; files?: string[]; execute?: boolean; profile?: string } = {},
) {
  const asked: string[] = [];
  const prompted: Array<Record<string, unknown>> = [];
  const searched: string[] = [];
  const loaded: string[] = [];
  const cancelled: string[] = [];
  const workflowOptions: Array<{ templateSource?: unknown; connected?: boolean; parentIds?: string[] }> = [];
  const lookedUp: string[][] = [];
  const output = { startSpinner: () => ({ stop: () => {}, fail: () => {} }), print: () => {}, info: () => {}, warn: () => {}, cancel: (m: string) => { cancelled.push(m); }, outro: () => {} };
  const deps = {
    promptMissingArgs: async (arg: string | undefined, o: Record<string, unknown>) => {
      prompted.push(o);
      return { templatePath: arg, platform: session.platform ?? "mock", dryRun: true };
    },
    getNonInteractiveLiveExecutionError,
    resolveRecordedTemplate: async (p: { queryWorkItems(f: unknown): Promise<unknown> }, ids: string[]) => {
      lookedUp.push(ids);
      await p.queryWorkItems({});
      return recorded;
    },
    findTemplateFiles: async (name: string) => {
      searched.push(name);
      return session.files ?? [];
    },
    resumeCommand,
    loadTemplate: async (path: string) => {
      loaded.push(path);
      return { name: "T" };
    },
    parseConcurrency: () => ({ parentConcurrency: 1, taskConcurrency: 1, dependencyConcurrency: 1 }),
    initPlatform: async () => platformFake,
    resolveNormalization: async () => false,
    renderFilterCriteria: () => {},
    confirmLiveExecution: async () => {},
    runWorkflow: async (_t: unknown, _p: unknown, options: { templateSource?: unknown; connected?: boolean; parentIds?: string[] }) => {
      workflowOptions.push(options);
      return {};
    },
    printReport: () => 0,
  } as unknown as GenerateCommandApplicationDeps;
  let error: unknown;
  try {
    await runGenerateCommandApplication({
      templateArg,
      options: { ...baseOptions, ...(session.parent ? { parent: session.parent } : {}), autoApprove: session.autoApprove, execute: session.execute ?? false },
      config: { profile: session.profile } as never,
      prompts: { confirm: async (o: { message: string; initialValue?: boolean }) => { asked.push(`${o.message}|${o.initialValue}`); return session.answer ?? false; } } as never,
      isTTYSession: session.tty ?? false,
      isQuiet: session.quiet ?? false,
      outputPolicy: { showStandardOutput: true, showClackStatus: true } as never,
      output: output as never,
      deps,
    });
  } catch (e) {
    error = e;
  }
  return { lookedUp, prompted, loaded, cancelled, workflowOptions, error, platformFake, asked, searched };
}

describe("generate --resume --parent without a Template", () => {
  test("uses the Catalog Template the Parent Work Items record", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" });
    expect(result.loaded).toEqual(["template:backend-api"]);
    expect(result.workflowOptions[0]?.templateSource).toEqual({ kind: "catalog", ref: "backend-api" });
  });

  test("authenticates before reading the recorded Template, and only once", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" });
    expect(result.error).toBeUndefined();
    expect(result.platformFake.calls).toEqual(["authenticate", "query"]);
    expect(result.workflowOptions[0]?.connected).toBe(true);
  });

  test("a comma list names the same Parent Work Items as a space list, for the lookup and the run", async () => {
    const comma = await run(undefined, { ok: true, ref: "template:backend-api" }, undefined, { parent: ["39,67"] });
    const spaced = await run(undefined, { ok: true, ref: "template:backend-api" }, undefined, { parent: ["39", "67"] });
    expect(comma.lookedUp).toEqual([["39", "67"]]);
    expect(comma.workflowOptions[0]?.parentIds).toEqual(["39", "67"]);
    expect(comma.lookedUp).toEqual(spaced.lookedUp);
    expect(comma.platformFake.calls).toEqual(["authenticate", "query"]);
  });

  test("repeated IDs are looked up once", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" }, undefined, { parent: ["1,1", "2", "1"] });
    expect(result.lookedUp).toEqual([["1", "2"]]);
  });

  test("an invalid ID fails before authenticating or reading any Parent Work Item", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" }, undefined, { parent: ["39abc,67"], platform: "azure-devops" });
    expect(result.error).toBeInstanceOf(ExitError);
    expect(result.platformFake.calls).toEqual([]);
    expect(result.lookedUp).toEqual([]);
  });

  test("asks for the platform from the connection (profile) and marks the Template optional", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" }, undefined, { profile: "work" });
    expect(result.prompted[0]).toMatchObject({ profile: "work", templateOptional: true });
  });

  test("refuses with the reason when the Parent Work Items don't record one usable Template", async () => {
    const result = await run(undefined, { ok: false, message: "PARENT 1 records no Template" });
    expect(result.cancelled).toContain("PARENT 1 records no Template");
    expect(result.error).toBeInstanceOf(ExitError);
    expect(result.loaded).toEqual([]);
  });

  test("a named Template is used as given, with no lookup", async () => {
    const result = await run("template:other", { ok: false, message: "unused" });
    expect(result.loaded).toEqual(["template:other"]);
    expect(result.error).toBeUndefined();
  });

  describe("when the Tasks record a Template file", () => {
    const file = (name = "Checkout") => ({ ok: false as const, message: "file", fileTemplateName: name });

    test("one match, interactive, confirmed: resumes with that file", async () => {
      const result = await run(undefined, file(), undefined, { tty: true, files: ["./checkout.atomize.yaml"], answer: true });
      expect(result.asked).toEqual(["Resume with ./checkout.atomize.yaml?|false"]);
      expect(result.loaded).toEqual(["./checkout.atomize.yaml"]);
      expect(result.workflowOptions[0]?.templateSource).toEqual({ kind: "file" });
      expect(result.error).toBeUndefined();
    });

    test("one match, interactive, declined: refuses with the command", async () => {
      const result = await run(undefined, file(), undefined, { tty: true, files: ["./checkout.atomize.yaml"], answer: false });
      expect(result.loaded).toEqual([]);
      expect(result.error).toBeInstanceOf(ExitError);
      expect(result.cancelled[0]).toContain("atomize generate ./checkout.atomize.yaml --parent 1 2 --resume");
    });

    test("several matches: lists each command and never asks", async () => {
      const result = await run(undefined, file(), undefined, { tty: true, files: ["./a.yaml", "sub/b.yaml"] });
      expect(result.asked).toEqual([]);
      expect(result.loaded).toEqual([]);
      expect(result.error).toBeInstanceOf(ExitError);
      expect(result.cancelled[0]).toContain("atomize generate ./a.yaml --parent 1 2 --resume");
      expect(result.cancelled[0]).toContain("atomize generate sub/b.yaml --parent 1 2 --resume");
    });

    test("no match: names the Template, the command to run and the Catalog route", async () => {
      const result = await run(undefined, file(), undefined, { tty: true });
      expect(result.asked).toEqual([]);
      expect(result.error).toBeInstanceOf(ExitError);
      const message = result.cancelled[0] ?? "";
      expect(message).toContain('("Checkout")');
      expect(message).toContain('atomize generate <path to "Checkout"> --parent 1 2 --resume');
      expect(message).toContain("atomize template install <file>");
    });

    test.each([
      ["no TTY", { tty: false }],
      ["--quiet / --json", { tty: true, quiet: true }],
      ["--auto-approve", { tty: true, autoApprove: true }],
    ])("non-interactive (%s): prints the suggestion and refuses without asking", async (_label, session) => {
      const result = await run(undefined, file(), undefined, { ...session, files: ["./checkout.atomize.yaml"], answer: true });
      expect(result.asked).toEqual([]);
      expect(result.loaded).toEqual([]);
      expect(result.error).toBeInstanceOf(ExitError);
      expect((result.error as ExitError).code).toBe(1);
      expect(result.cancelled[0]).toContain("atomize generate ./checkout.atomize.yaml --parent 1 2 --resume");
    });

    test("--execute carries into the suggested command", async () => {
      const result = await run(undefined, file(), undefined, { files: ["./c.yaml"], execute: true });
      expect(result.cancelled[0]).toContain("atomize generate ./c.yaml --parent 1 2 --resume --execute");
    });

    test("quotes and sanitizes everything derived from the Template's name or path", async () => {
      const result = await run(undefined, file("Evil\u001b[31m name"), undefined, { files: ["./my file's.yaml\u001b[2J"] });
      const message = result.cancelled[0] ?? "";
      expect(message).not.toContain("\u001b");
      // shellArg quotes per platform: double quotes on Windows, single quotes elsewhere
      expect(message).toContain(process.platform === "win32" ? '"./my file\'s.yaml"' : "'./my file'\\''s.yaml");
    });
  });

  test("mixed recorded Templates still refuse with their own message and no file search", async () => {
    const result = await run(undefined, { ok: false, message: "The named Parent Work Items record different Templates (a, b)." }, undefined, { tty: true, files: ["./x.yaml"] });
    expect(result.cancelled).toEqual(["The named Parent Work Items record different Templates (a, b)."]);
    expect(result.searched).toEqual([]);
    expect(result.asked).toEqual([]);
  });
});
