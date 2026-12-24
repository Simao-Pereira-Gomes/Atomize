import { type Command, Option } from "commander";

/**
 * A flag's former name, still accepted (ADR-0082) but left out of help. `flags` is the old flag as
 * declared, e.g. `--story <ids...>`.
 */
export function deprecatedAlias(flags: string): Option {
  return new Option(flags).hideHelp();
}

/**
 * Moves what a former flag name was given onto the current one, and says so on stderr so JSON output
 * stays parseable. A value list is added to; otherwise the current flag, when typed, wins.
 */
export function applyDeprecatedAlias(command: Command, from: string, to: string): void {
  const flagOf = (key: string) => `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
  const value: unknown = command.getOptionValue(from);
  if (value === undefined) return;
  process.stderr.write(`Warning: ${flagOf(from)} is deprecated; use ${flagOf(to)}.\n`);

  const current: unknown = command.getOptionValue(to);
  if (Array.isArray(value) && Array.isArray(current)) command.setOptionValueWithSource(to, [...current, ...value], "cli");
  else if (command.getOptionValueSource(to) !== "cli") command.setOptionValueWithSource(to, value, "cli");
}
