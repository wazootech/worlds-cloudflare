import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { toRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";
import { hashQuads } from "@wazootech/worlds-sdk/quad-store";
import type { InsertQuadRow } from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import {
  TRIPLE_TERM_TYPE,
  decodeTripleTerm,
  encodeTripleTerm,
} from "./triple-term.ts";

const { quad, literal } = DataFactory;

/**
 * quadFromD1Row reconstructs an RDF/JS quad from a D1 `quads` table row.
 * Rows come from the D1ConnectionDriver, which exposes plain column records
 * (not the @cloudflare/workers-types array-like Row).
 */
export function quadFromD1Row(row: Record<string, unknown>): rdfjs.Quad {
  const subject = toRdfjsTerm({
    termType: String(row.s_type),
    value: String(row.s),
  }) as rdfjs.Quad_Subject;
  const predicate = toRdfjsTerm({
    termType: "NamedNode",
    value: String(row.p),
  }) as rdfjs.Quad_Predicate;
  const object = objectFromD1Row(row);
  const graph = toRdfjsTerm({
    termType: String(row.g_type),
    value: String(row.g),
  }) as rdfjs.Quad_Graph;

  return quad(subject, predicate, object, graph);
}

/**
 * objectFromD1Row reads the object, with its base direction when the row has
 * one. A triple term is decoded here because the shared `toRdfjsTerm` has no
 * triple terms (wazootech/worlds-sdk-ts#343).
 */
function objectFromD1Row(row: Record<string, unknown>): rdfjs.Quad_Object {
  if (row.o_type === TRIPLE_TERM_TYPE) return decodeTripleTerm(String(row.o));
  const direction = row.o_direction;
  if (row.o_lang && (direction === "ltr" || direction === "rtl")) {
    return literal(String(row.o), { language: String(row.o_lang), direction });
  }
  return toRdfjsTerm({
    termType: String(row.o_type),
    value: String(row.o),
    language: row.o_lang ? String(row.o_lang) : undefined,
    datatype: row.o_datatype ? String(row.o_datatype) : undefined,
  }) as rdfjs.Quad_Object;
}

/** quadToInsertRow flattens a quad into a D1 insert row with a content-addressed id. */
export async function quadToInsertRow(
  quad: rdfjs.Quad,
): Promise<InsertQuadRow> {
  const [id] = await hashQuads([quad]);
  return buildInsertRow(quad, id);
}

/** buildInsertRow flattens a quad into a D1 insert row under its already-computed content hash. */
export function buildInsertRow(quad: rdfjs.Quad, id: string): InsertQuadRow {
  const subject = quad.subject;
  const object = quad.object;
  const graph = quad.graph;
  return {
    quad_id: id,
    s: subject.value,
    s_type: subject.termType,
    p: quad.predicate.value,
    o: object.termType === "Quad" ? encodeTripleTerm(object) : object.value,
    o_type: object.termType,
    o_datatype:
      object.termType === "Literal"
        ? ((object as rdfjs.Literal).datatype?.value ?? null)
        : null,
    o_lang:
      object.termType === "Literal"
        ? (object as rdfjs.Literal).language || null
        : null,
    ...(object.termType === "Literal" &&
      (object as rdfjs.Literal).direction && {
        o_direction: (object as rdfjs.Literal).direction,
      }),
    g: graph.value,
    g_type: graph.termType,
  };
}
