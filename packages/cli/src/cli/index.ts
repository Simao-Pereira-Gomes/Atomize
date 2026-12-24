#!/usr/bin/env node
// First, so a dependency's url.parse() deprecation warning never lands in the middle of a prompt.
import "./silence-dependency-warnings";
import { parseConfig } from "@config/config";
import { configureLogger } from "@config/logger";
import chalk from "chalk";
import { Command } from "commander";
import { name, version } from "../../package.json";
import { makeAuthCommand } from "./commands/auth/auth.command";
import { fieldsCommand } from "./commands/fields/fields.command";
import { makeGenerateCommand } from "./commands/generate.command";
import { previewCommand } from "./commands/preview.command";
import { queriesCommand } from "./commands/queries/queries.command";
import { telemetryCommand } from "./commands/telemetry.command";
import { templateCommand } from "./commands/template/template.command";
import { makeUndoCommand } from "./commands/undo.command";
import { validateCommand } from "./commands/validate.command";
import { loadEnvFile } from "./env-loader";
import { exitWith } from "./telemetry/telemetry";
import { maybeShowTelemetryHint } from "./telemetry/telemetry-hint";
import { runUpdateNotifier } from "./update-notifier";
import { ExitError } from "./utilities/exit-codes";
import { createOutputSink } from "./utilities/output-sink";
import { createPromptDriver } from "./utilities/prompt-driver";
import { writeManagedOutput } from "./utilities/terminal-output";

const config = parseConfig(process.env);
configureLogger(config);

const program = new Command();

program
	.name("atomize")
	.description("Automatically generate tasks from Work Items")
	.version(version)
	.option(
		"--env-file <path>",
		"load environment variables from file (shell env takes precedence)",
	);

program.hook("preAction", async () => {
	const { envFile } = program.opts();
	if (envFile) {
		try {
			loadEnvFile(envFile);
		} catch (err) {
			writeManagedOutput("stderr", chalk.red(`Error: ${(err as Error).message}`));
			await exitWith(1, { hint: false });
		}
	}

	await runUpdateNotifier({ name, version }, {
		env: { ATOMIZE_UPDATE_NOTIFIER: config.updateNotifier },
	});
});

// Commands that finish by returning land here; `generate` exits through exitWith, which shows it too.
program.hook("postAction", (_program, actionCommand) => {
	let command: Command | null = actionCommand;
	while (command) {
		if (command.name() === "telemetry") return;
		command = command.parent;
	}
	if (process.exitCode) return;
	maybeShowTelemetryHint();
});

const banner = `
${chalk.cyan("    ___  __                  _         ")}
${chalk.cyan("   /   |/ /_____  ____ ___  (_)___  ___")}
${chalk.cyan("  / /| / __/ __ \\/ __ \\__ \\/ /  / / _ \\")}
${chalk.cyan(" / ___ / /_/ /_/ / / / / / / / /_/ /  __/")}
${chalk.cyan("/_/  |_\\__/\\____/_/ /_/ /_/_/\\__,_/\\___/")}

${chalk.gray("Break down Parent Work Items, build up velocity.")}
`;

program.addHelpText("beforeAll", banner);
program.addCommand(makeAuthCommand(config));
program.addCommand(fieldsCommand);
program.addCommand(queriesCommand);
program.addCommand(validateCommand);
program.addCommand(previewCommand);
program.addCommand(makeGenerateCommand(createOutputSink, createPromptDriver(), config));
program.addCommand(makeUndoCommand(config));
program.addCommand(templateCommand);
program.addCommand(telemetryCommand);
if (process.argv.length === 2) {
	program.help();
}

// A cancellation (Ctrl+C at a prompt) that no command caught still exits with its own code.
await program.parseAsync().catch(async (error: unknown) => {
	if (error instanceof ExitError) await exitWith(error.code, { hint: false });
	throw error;
});
