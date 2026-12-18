import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const packageRoot = resolve(import.meta.dir, "../..");

async function runCli(args: string[]) {
	const proc = Bun.spawn(["bun", "run", "src/cli/index.ts", ...args], {
		cwd: packageRoot,
		env: {
			...process.env,
			ATOMIZE_UPDATE_NOTIFIER: "false",
		},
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

describe("template resolve command", () => {
	test("prints composition errors in quiet mode for extension callers", async () => {
		const result = await runCli([
			"template",
			"resolve",
			"--quiet",
			"tests/fixtures/templates/circular-a.yaml",
		]);

		expect(result.exitCode).toBe(1);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain("Composition failed: Circular inheritance detected");
	});

	test("prints each Task with its Task Defaults applied and omits the taskDefaults block", async () => {
		const dir = await mkdtemp(join(tmpdir(), "atomize-resolve-"));
		const file = join(dir, "defaults.yaml");
		await writeFile(
			file,
			[
				'version: "1.0"',
				"name: Defaults",
				'filter: { workItemTypes: ["User Story"] }',
				"taskDefaults: { tags: [team], priority: 2, assignTo: '@ParentAssignee' }",
				"tasks:",
				"  - { title: Plain, estimationPercent: 50 }",
				"  - { title: Own, estimationPercent: 50, tags: [mine], priority: 1 }",
				"",
			].join("\n"),
		);

		const result = await runCli(["template", "resolve", "--quiet", file]);

		expect(result.exitCode).toBe(0);
		expect(result.stdout).not.toContain("taskDefaults");
		expect(result.stdout).toContain("assignTo: \"@ParentAssignee\"");
		expect(result.stdout).toMatch(/title: Own[\s\S]*tags:\n\s+- mine\n\s+- team[\s\S]*priority: 1/);
		expect(result.stdout).toMatch(/title: Plain[\s\S]*priority: 2/);
	});
});
