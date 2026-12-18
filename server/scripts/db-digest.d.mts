import type { DatabaseSync } from "node:sqlite";

export function dbDigest(db: DatabaseSync): string;
