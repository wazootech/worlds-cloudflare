import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { filterQuads, type QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import type { VectorSearchHit } from "./vector-search/mod.ts";

const { literal, namedNode, quad } = DataFactory;

/**
 * filterVectorHits keeps the hits that match a request's include and exclude,
 * in order, with the meaning they have for stored facts and for the keyword
 * query. The vector index can only filter on `world_id`, so this runs after its
 * query. The index then returns its nearest `candidateCount` hits of the whole
 * world, and a narrow filter can leave fewer vector results than that. The
 * keyword query filters in SQL and is not affected.
 */
export function filterVectorHits(
  hits: VectorSearchHit[],
  filter: QuadFilter,
): VectorSearchHit[] {
  const matches = filterQuads(filter);
  return hits.filter(({ metadata }) =>
    matches(
      quad(
        namedNode(metadata?.subject ?? ""),
        namedNode(metadata?.predicate ?? ""),
        literal(metadata?.value ?? ""),
        namedNode(metadata?.graph ?? ""),
      ),
    ),
  );
}
