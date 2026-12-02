import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceQueryResult,
} from "@worlds/sdk/quad-store";
import { collectQuadsFromStream, hashQuads } from "@worlds/sdk/quad-store";
import type { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { chunk } from "./d1-provenance-sql.ts";
import {
  D1ProvenanceStore,
  type D1ProvenanceStoreOptions,
} from "./d1-provenance-store.ts";

/**
 * queryD1Provenance pairs each quad matching the pattern with its records and
 * history. Quads written before the world opted in come back with none.
 */
export async function queryD1Provenance(
  request: ProvenanceQueryRequest,
  options: D1ProvenanceStoreOptions & { store: D1RdfjsStore },
): Promise<ProvenanceQueryResponse> {
  const provenance = new D1ProvenanceStore(options);
  const quads = await collectQuadsFromStream(
    options.store.match(
      request.subject ?? null,
      request.predicate ?? null,
      request.object ?? null,
      null,
    ),
  );
  const ids = quads.length > 0 ? hashQuads(quads) : [];
  const results: ProvenanceQueryResult[] = [];
  for (const group of chunk(ids)) {
    const loaded = await provenance.load(group);
    for (const quadId of group) {
      results.push({
        quadId,
        quad: quads[results.length]!,
        records: await loaded.list({ quadId }),
        history: await loaded.history(quadId),
      });
    }
  }
  return { results };
}
