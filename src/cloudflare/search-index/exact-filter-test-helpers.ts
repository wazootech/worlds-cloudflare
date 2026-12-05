import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { cosineSimilarity } from "./cosine-similarity.ts";
import type { VectorizeIndexLike } from "./vector-search/mod.ts";

const { defaultGraph, literal, namedNode, quad } = DataFactory;

type Stored = Parameters<VectorizeIndexLike["upsert"]>[0][number];

/**
 * LimitedVectorize ranks by cosine after its metadata filter, as Vectorize does,
 * and rejects what Vectorize rejects: over 50 results with metadata, over 20 ids
 * per read. It counts the calls.
 */
export class LimitedVectorize implements VectorizeIndexLike {
  public readonly calls = { query: 0, getByIds: 0 };
  private readonly stored = new Map<string, Stored>();

  public query: VectorizeIndexLike["query"] = async (vector, options) => {
    this.calls.query++;
    const topK = options?.topK ?? 5;
    if (topK > 50) throw new Error(`topK ${topK} is over 50`);
    const matches = [...this.stored.values()]
      .filter(({ metadata }) =>
        Object.entries(options?.filter ?? {}).every(
          ([key, value]) => metadata?.[key] === value,
        ),
      )
      .map(({ id, values, metadata }) => ({
        id,
        metadata,
        score: cosineSimilarity(vector, values),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
    return { matches, count: matches.length };
  };

  public async upsert(vectors: Stored[]) {
    for (const vector of vectors) this.stored.set(vector.id, vector);
  }

  public async deleteByIds(ids: string[]) {
    for (const id of ids) this.stored.delete(id);
  }

  public getByIds: VectorizeIndexLike["getByIds"] = async (ids) => {
    this.calls.getByIds++;
    if (ids.length > 20) throw new Error("too many ids in payload");
    // Not in the order asked for.
    return [...this.stored.values()].filter(({ id }) => ids.includes(id));
  };
}

/** fact makes a fact whose text is `distance` away from every query. */
export const fact = (
  distance: number,
  subject: string,
  predicate = "urn:p",
  graph?: string,
) =>
  quad(
    namedNode(subject),
    namedNode(predicate),
    literal(`distance ${distance}`),
    graph ? namedNode(graph) : defaultGraph(),
  );

/** scoreAt is the score of a fact at `distance`. */
export const scoreAt = (distance: number) => 1 / Math.sqrt(1 + distance ** 2);

/**
 * createExactFilterWorld stores `quads` in a world that returns
 * `candidateCount` candidates per search, three by default. No query shares a
 * word with a fact, so only vectors match.
 */
export async function createExactFilterWorld(
  quads: ReturnType<typeof fact>[],
  vectorize: VectorizeIndexLike = new LimitedVectorize(),
  candidateCount = 3,
) {
  const d1 = await createTestD1();
  const sdk = await createCloudflareWorldsSdk({
    database: d1.database,
    worldId: "w_00000000000000000000000001",
    candidateCount,
    vectorize,
    vectorDimensions: 2,
    embeddingService: {
      embed: async (texts: string[]) =>
        texts.map((text) => [
          1,
          Number(/^distance (.*)$/.exec(text)?.[1] ?? 0),
        ]),
    },
  });
  await sdk.import({ source: { kind: "quads", quads } });
  return {
    d1,
    sdk,
    /** search returns the subject and score of each result. */
    search: async (filter: Partial<SearchRequest>) => {
      const { results } = await sdk.search({ query: "breakfast", ...filter });
      return (results ?? []).map(({ subject, score }) => [subject, score]);
    },
  };
}
