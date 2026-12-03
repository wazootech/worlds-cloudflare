import assert from "node:assert/strict";
import test from "node:test";
import type { Quad } from "@rdfjs/types";
import type { ImportMode } from "@wazootech/worlds-sdk/quad-store";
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
      });
    }
    assert.ok(nth > 3, `only ${nth - 1} failure points were exercised`);
  });
}
