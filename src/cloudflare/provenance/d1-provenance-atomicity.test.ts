import assert from "node:assert/strict";
import test from "node:test";
import type { Quad } from "@rdfjs/types";
import { hashQuads, type ImportMode } from "@wazootech/worlds-sdk/quad-store";
import { rejected } from "../../../test/thrown.ts";
import {
  disagreements,
  EX,
  fact,
  failBatch,
  importOf,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const items = (from: number, to: number): Quad[] =>
  Array.from({ length: to - from }, (_, i) =>
    fact(`item-${from + i}`, "n", String(from + i)),
  );

/** BATCH is small enough to force the multi-batch path, where a commit is not atomic. */
const BATCH = 3;

test("provenance: a failed atomic commit leaves no records", () =>
  withD1(async (substrate) => {
    const seeded = await openWorld(substrate);
    await seeded.sdk.import(importOf(items(0, 4)));
    const before = await seeded.store.list();
    const { database } = failBatch(substrate.database, 0);
    const { sdk } = await openWorld(substrate, { database });
    await rejected(() =>
      sdk.import(importOf(items(2, 8), { mode: "replace" })),
    );
    assert.deepEqual(await seeded.store.list(), before);
    assert.deepEqual(await disagreements(substrate), []);
  }));

type World = Awaited<ReturnType<typeof openWorld>>["sdk"];

/** Items 2 and 3 are kept and the rest are new; a replace also drops 0 and 1. */
const overlapping = (mode: ImportMode) => (sdk: World) =>
  sdk.import(importOf(items(2, 10), { mode }));

const COMMITS: Record<string, (sdk: World) => Promise<unknown>> = {
  "merge import": overlapping("merge"),
  "replace import": overlapping("replace"),
  "SPARQL correction": (sdk) =>
    sdk.sparql({
      query: `PREFIX ex: <${EX}> DELETE { ?s ex:n ?o } INSERT { ?s ex:n "new" ; ex:seen "yes" } WHERE { ?s ex:n ?o }`,
    }),
};

for (const [name, commit] of Object.entries(COMMITS)) {
  test(`provenance: a ${name} that fails at any batch leaves records that match the store`, async () => {
    let nth = 0;
    for (let failed = true; failed; nth++) {
      await withD1(async (substrate) => {
        const seeded = await openWorld(substrate);
        await seeded.sdk.import(importOf(items(0, 4)));
        const { database } = failBatch(substrate.database, nth);
        const { sdk } = await openWorld(substrate, {
          database,
          maxWriteBatchSize: BATCH,
          // Chunk rows follow the provenance rows, so a commit can fail after both.
          searchIndexOnImport: "incremental",
        });
        failed = await commit(sdk).then(
          () => false,
          () => true,
        );
        const wrong = await disagreements(substrate);
        assert.deepEqual(wrong, [], `failing batch ${nth}`);
        if (failed) {
          const writes = await seeded.store.list({ type: "write" });
          assert.equal(writes.length, 4, `failing batch ${nth} kept a write`);
        }
      });
    }
    assert.ok(nth > 3, `only ${nth - 1} failure points were exercised`);
  });
}

// Its records go first, then three deletes of up to 100 quads, two statements a batch.
for (const [nth, removed] of [
  [1, 0],
  [2, 200],
] as const) {
  test(`provenance: a large delete that fails after removing ${removed} facts records only those`, () =>
    withD1(async (substrate) => {
      const seeded = await openWorld(substrate);
      await seeded.sdk.import(importOf(items(0, 250)));
      const { database } = failBatch(substrate.database, nth);
      const { sdk } = await openWorld(substrate, {
        database,
        maxWriteBatchSize: 2,
      });
      await rejected(() =>
        sdk.sparql({
          query: `PREFIX ex: <${EX}> DELETE { ?s ex:n ?o } INSERT { ex:x ex:y "z" } WHERE { ?s ex:n ?o }`,
        }),
      );
      const removals = await seeded.store.list({ type: "remove" });
      assert.equal(removals.length, removed);
      assert.deepEqual(await disagreements(substrate), []);
    }));
}

test("provenance: a replace that fails partway records the loss of facts from before provenance", async () => {
  for (let nth = 1; nth <= 3; nth++) {
    await withD1(async (substrate) => {
      const old = await openWorld(substrate, { provenance: undefined });
      await old.sdk.import(importOf(items(0, 4)));
      const { database } = failBatch(substrate.database, nth);
      const { sdk, store } = await openWorld(substrate, {
        database,
        maxWriteBatchSize: BATCH,
      });
      await rejected(() =>
        sdk.import(importOf(items(2, 10), { mode: "replace" })),
      );
      const { rows } = await substrate.connection.execute<{ quad_id: string }>({
        sql: "SELECT quad_id FROM quads",
      });
      const left = rows.map((row) => row.quad_id);
      const records = await store.list();
      const lost = hashQuads(items(0, 4)).filter((id) => !left.includes(id));
      assert.deepEqual(
        records.map(({ type, quadId }) => `${type} ${quadId}`).sort(),
        lost.map((id) => `remove ${id}`).sort(),
        `failing batch ${nth}`,
      );
    });
  }
});
