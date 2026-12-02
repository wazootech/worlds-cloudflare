import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  QuadFilter,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  isReplaceImportCommit,
  preparePatch,
} from "@wazootech/worlds-sdk/quad-store";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildDeleteWriteRecords,
  buildInsertProvenance,
  type ProvenanceEntry,
} from "./d1-provenance-sql.ts";
import {
  lookupStoredQuads,
  type ReadStoredQuadsOptions,
  streamStoredQuads,
} from "./read-stored-quads.ts";

/** D1ProvenancePlan is the provenance one commit writes alongside its quads. */
export interface D1ProvenancePlan {
  /** removals record the quads the commit takes out of the world. */
  removals: D1Statement[];

  /** writes record the quads the commit adds, linked to the ones they correct. */
  writes: D1Statement[];

  /** cleanup makes the records true again after a partial write was undone. */
  cleanup: D1Statement[];
}

/** positionKey identifies the statement a quad makes; a correction changes only the object. */
function positionKey(s: string, p: string, g: string): string {
  return JSON.stringify([s, p, g]);
}

function positionOf(quad: rdfjs.Quad): string {
  return positionKey(
    quad.subject.value,
    quad.predicate.value,
    quad.graph.value,
  );
}

/**
 * planD1Provenance works out, before anything is written, which quads a commit
 * really adds and removes. A quad the world already holds gets no new record, so
 * importing the same data again neither grows the table nor makes an old quad
 * look newly written. The SDK's in-memory store records every insertion instead.
 */
export async function planD1Provenance(
  patch: Patch,
  context: TransactionContext | undefined,
  options: ReadStoredQuadsOptions & QuadFilter,
): Promise<D1ProvenancePlan> {
  const { worldId } = options;
  const replacing = isReplaceImportCommit(context);
  const prepared = preparePatch(patch, options);
  const inserted = new Map(
    prepared.insertionIds.map((id, i) => [id, prepared.insertions[i]!]),
  );
  const insertedPositions = new Set([...inserted.values()].map(positionOf));

  const kept: string[] = [];
  const removed: ProvenanceEntry[] = [];
  const supersededAt = new Map<string, string>();
  const stored = replacing
    ? streamStoredQuads(options)
    : lookupStoredQuads([...inserted.keys(), ...prepared.deletionIds], options);
  for await (const row of stored) {
    if (inserted.has(row.id)) {
      kept.push(row.id);
      continue;
    }
    removed.push([row.id]);
    const position = positionKey(row.s, row.p, row.g);
    if (insertedPositions.has(position)) supersededAt.set(position, row.id);
  }

  const keptIds = new Set(kept);
  const written: ProvenanceEntry[] = [];
  for (const [id, quad] of inserted) {
    if (!keptIds.has(id)) {
      written.push([id, supersededAt.get(positionOf(quad))]);
    }
  }
  // A replace wipes and rewrites what it keeps, so undoing its inserts loses it.
  const lostByCleanup = replacing ? kept : [];
  const stamp = {
    ...context?.provenance,
    recordedAt: new Date().toISOString(),
  };
  return {
    removals: buildInsertProvenance("remove", removed, stamp, worldId),
    writes: buildInsertProvenance("write", written, stamp, worldId),
    cleanup: [
      ...buildDeleteWriteRecords(
        written.map(([id]) => id),
        stamp.recordedAt,
        worldId,
      ),
      ...buildInsertProvenance(
        "remove",
        lostByCleanup.map((id): ProvenanceEntry => [id]),
        stamp,
        worldId,
      ),
    ],
  };
}
