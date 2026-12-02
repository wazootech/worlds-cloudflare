import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { chunk, PROVENANCE_IDS_PER_STATEMENT } from "./d1-provenance-sql.ts";

/** StoredQuad is the part of a `quads` row that provenance needs. */
export interface StoredQuad {
  id: string;
  s: string;
  p: string;
  g: string;
}

/** ReadStoredQuadsOptions scopes a read of the `quads` table. */
export interface ReadStoredQuadsOptions {
  connection: D1ConnectionDriver;
  worldId?: string;

  /** inferenceEnabled skips inferred rows: only assertions have provenance. */
  inferenceEnabled?: boolean;
}

/** selectStored runs one read; it names `derived` only when inference guarantees the column. */
async function selectStored(
  condition: string,
  arg: string,
  options: ReadStoredQuadsOptions,
): Promise<StoredQuad[]> {
  const { rows } = await options.connection.execute<StoredQuad>({
    sql: `SELECT quad_id AS id, s, p, g FROM quads WHERE ${condition}${
      options.worldId ? " AND world_id = ?" : ""
    }${
      options.inferenceEnabled ? " AND derived = 0" : ""
    } ORDER BY quad_id LIMIT ${PROVENANCE_IDS_PER_STATEMENT}`,
    args: [arg, ...(options.worldId ? [options.worldId] : [])],
  });
  return rows;
}

/** lookupStoredQuads yields the quads among `ids` that the world holds. */
export async function* lookupStoredQuads(
  ids: readonly string[],
  options: ReadStoredQuadsOptions,
): AsyncGenerator<StoredQuad> {
  for (const group of chunk([...new Set(ids)])) {
    yield* await selectStored(
      "quad_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(group),
      options,
    );
  }
}

/** streamStoredQuads yields every quad of the world, a page at a time. */
export async function* streamStoredQuads(
  options: ReadStoredQuadsOptions,
): AsyncGenerator<StoredQuad> {
  let after = "";
  for (;;) {
    const rows = await selectStored("quad_id > ?", after, options);
    yield* rows;
    if (rows.length < PROVENANCE_IDS_PER_STATEMENT) return;
    after = rows[rows.length - 1]!.id;
  }
}
