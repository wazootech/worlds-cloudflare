import type { SqlDialect } from "@wazootech/worlds-sqlite/sql-core";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1ProvenancePlan } from "./plan-d1-provenance.ts";

/**
 * withProvenance adds a plan's statements to a commit dialect, so they join the
 * commit's own batch: removals before the first delete or wipe, writes after the
 * quads they describe. Create one per commit, like the dialect itself.
 */
export function withProvenance(
  dialect: SqlDialect<D1Statement>,
  plan: D1ProvenancePlan,
): SqlDialect<D1Statement> {
  const pendingRemovals = [...plan.removals];
  const takeRemovals = () => pendingRemovals.splice(0);
  return {
    ...dialect,
    buildWipe: () => [...takeRemovals(), ...dialect.buildWipe()],
    buildDeletions: (keys, hashes) => [
      ...takeRemovals(),
      ...dialect.buildDeletions(keys, hashes),
    ],
    buildInserts: (quads, keys, hashes) => [
      ...dialect.buildInserts(quads, keys, hashes),
      ...plan.writes,
    ],
    buildCleanup: (keys, hashes) => [
      ...dialect.buildCleanup(keys, hashes),
      ...plan.cleanup,
    ],
  };
}
