import type { Quad } from "@rdfjs/types";
import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceQueryResult,
} from "@worlds/sdk/quad-store";
import { hashQuads } from "@worlds/sdk/quad-store";
import type {
  D1QuadStream,
  D1RdfjsStore,
} from "@/cloudflare/rdfjs-store/mod.ts";
import { chunk } from "./d1-provenance-sql.ts";
import {
  D1ProvenanceStore,
  type D1ProvenanceStoreOptions,
} from "./d1-provenance-store.ts";

/** takeQuads reads up to `limit` quads, then stops, so no further pages are fetched. */
function takeQuads(stream: D1QuadStream, limit = Infinity): Promise<Quad[]> {
  return new Promise((resolve, reject) => {
    const quads: Quad[] = [];
    stream.on("error", reject);
    stream.on("end", () => resolve(quads));
    stream.on("data", (quad) => {
      quads.push(quad);
      if (quads.length < limit) return;
      stream.destroy();
      resolve(quads);
    });
  });
}

/**
 * queryD1Provenance pairs each quad matching the pattern, up to the request's
 * limit, with its records and history. Quads written before the world opted in come back with none.
 */
export async function queryD1Provenance(
  request: ProvenanceQueryRequest,
  options: D1ProvenanceStoreOptions & { store: D1RdfjsStore },
): Promise<ProvenanceQueryResponse> {
  const provenance = new D1ProvenanceStore(options);
  const quads = await takeQuads(
    options.store.match(
      request.subject ?? null,
      request.predicate ?? null,
      request.object ?? null,
      null,
    ),
    request.limit,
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
