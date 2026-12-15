import type { BackupType } from "./backup-policy";
import type { Db } from "mongodb";
import { RESTORE_CONTROL_COLLECTION } from "./database-restore-policy";

export type BackupOperation =
  | {
      kind: "backup";
      userId: string;
      type: BackupType;
      startedAt: number;
    }
  | {
      kind: "restore";
      userId: string;
      startedAt: number;
    };

let activeOperation: BackupOperation | null = null;
let cachedDistributedState:
  | { value: { active: boolean; completedToken?: string }; checkedAt: number }
  | null = null;
const DISTRIBUTED_STATE_CACHE_MS = 1_000;

export function getActiveBackupOperation(): BackupOperation | null {
  return activeOperation;
}

export function beginBackupOperation(
  operation:
    | { kind: "backup"; userId: string; type: BackupType }
    | { kind: "restore"; userId: string },
): (() => void) | null {
  if (activeOperation) return null;

  const ownedOperation = { ...operation, startedAt: Date.now() } as BackupOperation;
  activeOperation = ownedOperation;
  let released = false;

  return () => {
    if (released) return;
    released = true;
    if (activeOperation === ownedOperation) activeOperation = null;
  };
}

export function isDatabaseRestoreActive(): boolean {
  return activeOperation?.kind === "restore";
}

/**
 * Check both this process and the database-backed lease used by other app
 * instances. The `_id` lookup is indexed and happens before authenticated API
 * handlers access collections that may be moving during the restore swap.
 */
export async function getDatabaseRestoreMaintenanceState(
  db: Db | undefined,
): Promise<{ active: boolean; completedToken?: string }> {
  if (isDatabaseRestoreActive()) return { active: true };
  if (!db) return { active: false };
  const now = Date.now();
  if (
    cachedDistributedState &&
    now - cachedDistributedState.checkedAt < DISTRIBUTED_STATE_CACHE_MS
  ) {
    return cachedDistributedState.value;
  }
  const lease = await db
    .collection<{
      _id: string;
      token: string;
      state: "active" | "complete";
      expiresAt: Date;
    }>(RESTORE_CONTROL_COLLECTION)
    .findOne(
      { _id: "global" },
      { projection: { token: 1, state: 1, expiresAt: 1 } },
    );
  if (lease?.state === "active" && lease.expiresAt > new Date()) {
    const value = { active: true };
    cachedDistributedState = { value, checkedAt: now };
    return value;
  }
  const value = {
    active: false,
    completedToken: lease?.state === "complete" ? lease.token : undefined,
  };
  cachedDistributedState = { value, checkedAt: now };
  return value;
}
