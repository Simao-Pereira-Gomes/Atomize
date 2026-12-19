import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { discoverWorkspaceRoot } from "@sppg2001/atomize-core/services/template/workspace-root";
import { loadYamlFile } from "@sppg2001/atomize-core/templates/template-file";

const TEMPLATE_FILE = /\.(ya?ml)$/i;

/** The folders worth looking in: the current folder, and the project's folder when the repo has one. */
export function templateSearchFolders(cwd = process.cwd(), home = homedir()): string[] {
  const root = resolve(discoverWorkspaceRoot(cwd, home));
  return root === resolve(home) || root === resolve(cwd) ? [resolve(cwd)] : [resolve(cwd), root];
}

const display = (cwd: string, file: string): string => {
  const rel = relative(cwd, file);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) ? (rel.includes("/") || rel.includes("\\") ? rel : `./${rel}`) : file;
};

/**
 * Template files whose `name:` is `name`, looked for (not recursively) in `folders`. It reads each
 * file's YAML only, so nothing is composed, validated or fetched. A file that can't be read is skipped.
 */
export async function findTemplateFilesNamed(
  name: string,
  folders: string[] = templateSearchFolders(),
  cwd = process.cwd(),
): Promise<string[]> {
  const found = new Set<string>();
  for (const folder of folders) {
    let entries: string[];
    try {
      entries = (await readdir(folder, { withFileTypes: true })).filter((e) => e.isFile() && TEMPLATE_FILE.test(e.name)).map((e) => e.name).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(folder, entry);
      try {
        const doc = await loadYamlFile(path);
        if (typeof doc === "object" && doc !== null && (doc as { name?: unknown }).name === name) found.add(display(cwd, path));
      } catch {
        // not a Template, or unreadable: not a match
      }
    }
  }
  return [...found];
}
