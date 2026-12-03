import type * as rdfjs from "@rdfjs/types";
import {
  filterQuads,
  isReplaceImportCommit,
  type Patch,
  type TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import type { D1DerivedChanges } from "@/cloudflare/commit/d1-derived-changes.ts";
import type { D1QuadStoreOptions } from "@/cloudflare/quad-store/d1-quad-store.ts";
import { quadKey } from "@/cloudflare/inference/inference-planner.ts";
import {
  createD1ShaclSource,
  MAX_SHAPE_QUADS,
} from "./create-d1-shacl-source.ts";
import { SHAPES_GRAPH } from "./shapes-graph.ts";

/**
 * checkD1Patch rejects when a commit would add violations of the world's SHACL
 * shapes, counting the inferred quads it adds and removes. Call it before
 * anything is written. A world without shapes costs one indexed read, and never
 * loads the validator.
 */
export async function checkD1Patch(
  patch: Patch,
  context: TransactionContext | undefined,
  options: D1QuadStoreOptions,
  derived?: D1DerivedChanges,
): Promise<void> {
  if (options.shacl?.enabled === false) return;
  const matches = filterQuads(options);
  const insertions = patch.insertions.filter(matches);
  const deletions = patch.deletions.filter(matches);
  const source = createD1ShaclSource({
    connection: options.connection,
    worldId: options.worldId,
    inferenceEnabled: options.inference?.enabled === true,
  });
  const shapes = isReplaceImportCommit(context) ? [] : await source.shapes();
  if (shapes.length === 0 && !insertions.some(isShape)) return;

  const { InvalidShapesError, validateWrite } =
    await import("@wazootech/worlds-sdk/shacl");
  if (countShapesAfter(shapes, insertions, deletions) > MAX_SHAPE_QUADS) {
    throw new InvalidShapesError([
      `A world can have at most ${MAX_SHAPE_QUADS} quads of shapes.`,
    ]);
  }
  await validateWrite({
    patch: {
      // What is inferred from the shapes themselves isn't a shape.
      insertions: [
        ...insertions,
        ...(derived?.added ?? []).filter((quad) => !isShape(quad)),
      ],
      deletions: [
        ...deletions,
        ...(derived?.removed ?? []).filter((quad) => !isShape(quad)),
      ],
    },
    context,
    source: { ...source, shapes: () => Promise.resolve(shapes) },
    maxCheckedFacts: options.shacl?.maxCheckedFacts,
  });
}

function isShape(quad: rdfjs.Quad): boolean {
  return quad.graph.value === SHAPES_GRAPH;
}

function countShapesAfter(
  stored: rdfjs.Quad[],
  insertions: rdfjs.Quad[],
  deletions: rdfjs.Quad[],
): number {
  const keys = new Set(stored.map(quadKey));
  for (const quad of deletions) keys.delete(quadKey(quad));
  for (const quad of insertions) if (isShape(quad)) keys.add(quadKey(quad));
  return keys.size;
}
