import assert from "node:assert/strict";
import { test } from "node:test";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  buildInsertProvenance,
  buildSelectProvenanceChains,
  buildSelectQuadRecords,
} from "./d1-provenance-sql.ts";
import {
  EX,
  fact,
  importOf,
  iri,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const CORRECTIONS = 300;
const UNRELATED = 3000;
const stamp = { recordedAt: "2026-12-02T00:00:00.000Z" };

/** rowsRead runs a statement and returns what D1 bills for, with its result. */
async function rowsRead(
  { database }: TestD1,
  { sql, args }: D1Statement,
): Promise<{ read: number; rows: unknown[] }> {
  const statement = database.prepare(sql).bind(...(args as unknown[]));
  const { results, meta } = (await statement.all()) as unknown as {
    results: unknown[];
    meta: { rows_read: number };
  };
  return { read: meta.rows_read, rows: results };
}

for (const worldId of [undefined, "world-a"]) {
  test(`provenance: reads cost what they return, not the size of the world (${worldId ?? "unscoped"})`, () =>
    withD1(async (substrate) => {
      await openWorld(substrate, { worldId });
      const id = (i: number) => `value-${i}`;
      const chain = Array.from({ length: CORRECTIONS }, (_, i) =>
        i === 0 ? [id(0)] : [id(i), id(i - 1)],
      ) as [string, string?][];
      const unrelated = Array.from({ length: UNRELATED }, (_, i) => [
        `other-${i}`,
        `older-${i}`,
      ]) as [string, string][];
      await substrate.connection.batch([
        ...buildInsertProvenance("write", unrelated, stamp, worldId),
        ...buildInsertProvenance("write", chain, stamp, worldId),
      ]);

      const own = await rowsRead(
        substrate,
        buildSelectQuadRecords([id(CORRECTIONS - 1)], worldId),
      );
      assert.equal(own.rows.length, 1);
      assert.ok(own.read <= 10, `one record read ${own.read} rows`);

      for (const from of [0, CORRECTIONS / 2, CORRECTIONS - 1]) {
        const all = await rowsRead(
          substrate,
          buildSelectProvenanceChains([id(from)], worldId),
        );
        assert.equal(all.rows.length, CORRECTIONS);
        assert.ok(
          all.read <= CORRECTIONS * 20,
          `a chain of ${CORRECTIONS} read ${all.read} rows`,
        );
      }
    }));
}

test("provenance: history set to false leaves out the chain and keeps the records", () =>
  withD1(async (substrate) => {
    const { sdk } = await openWorld(substrate);
    const { sdk: brief } = await openWorld(substrate, {
      provenance: { enabled: true, history: false },
    });
    const color = (value: string) => fact("car", "color", value);
    await sdk.import(importOf([color("red")]));
    await brief.sparql({
      query: `PREFIX ex: <${EX}> DELETE { ?s ex:color ?o } INSERT { ?s ex:color "blue" } WHERE { ?s ex:color ?o }`,
      provenance: { writer: "agent-1" },
    });

    const subject = iri("car");
    const [full] = (await sdk.provenance({ subject })).results;
    const [short] = (await brief.provenance({ subject })).results;
    assert.equal(full!.history.supersedes.length, 1);
    assert.deepEqual(short!.records, full!.records);
    assert.equal(short!.records[0]!.supersedesQuadId, hashQuad(color("red")));
    assert.deepEqual(short!.history, {
      quadId: hashQuad(color("blue")),
      supersedes: [],
      supersededBy: [],
    });
  }));
