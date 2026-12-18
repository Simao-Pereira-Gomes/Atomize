import type { ChildTaskReader } from "./platform-capabilities";
import type { WorkItem } from "./work-item.interface";

/** One revision of a Work Item, as the platform's history reports it (Azure DevOps: `System.Rev`). */
export interface TaskRevision {
  /** 1 is the revision that created the Work Item; every later one is a change to it. */
  rev: number;
  /** The identity that made this revision (for revision 1, the Work Item's creator). Compared as the platform reports it. */
  changedBy: string;
  changedDate: Date;
}

/**
 * What a Platform Adapter offers so Undo can remove a Generation Run's Tasks (ADR-0076). Optional:
 * check with `supportsUndo`. An adapter reads and deletes only; it applies none of Undo's rules.
 */
export interface UndoPlatform extends ChildTaskReader {
  /** The identity Atomize acts as, in the same form as `TaskRevision.changedBy`. */
  getCurrentIdentity(): Promise<string>;
  /**
   * The Tasks the current identity created on or after `since`, newest or oldest in any order, with
   * `parentId`, `parentLinkComment` and `createdDate` filled in.
   */
  listTasksCreatedSince(since: Date): Promise<WorkItem[]>;
  /** The Work Item's revisions, oldest first; the first is its creation. */
  getTaskRevisions(id: string): Promise<TaskRevision[]>;
  /** Deletes the Task to the platform's recycle bin (recoverable by the user). */
  deleteTaskToRecycleBin(id: string): Promise<void>;
}

/** True when the connected adapter can take part in Undo. */
export function supportsUndo<P extends object>(platform: P): platform is P & UndoPlatform {
  const candidate = platform as Partial<UndoPlatform>;
  return (
    typeof candidate.getCurrentIdentity === "function" &&
    typeof candidate.listTasksCreatedSince === "function" &&
    typeof candidate.getTaskRevisions === "function" &&
    typeof candidate.deleteTaskToRecycleBin === "function" &&
    typeof candidate.getChildren === "function"
  );
}
