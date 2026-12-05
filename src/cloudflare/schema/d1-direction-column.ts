import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

const HAS_DIRECTION_COLUMN =
  "SELECT name FROM pragma_table_info('quads') WHERE name = 'o_direction'";

/**
 * ensureDirectionColumn adds `quads.o_direction`, the base direction of an
 * RDF 1.2 literal such as "x"@ar--rtl (worlds-cloudflare#138), to a database
 * created before the column existed. The change is additive: the column is
 * nullable, every existing row reads NULL (no direction, as it read before),
 * and no quad id changes. It is idempotent, so every ensureSchema runs it.
 *
 * SQLite has no ADD COLUMN IF NOT EXISTS, so it looks first. If another
 * isolate adds the column between the look and the ALTER, the ALTER fails
 * with "duplicate column name"; the second look then finds the column.
 */
export async function ensureDirectionColumn(
  connection: D1ConnectionDriver,
): Promise<void> {
  if (await hasDirectionColumn(connection)) return;
  try {
    await connection.execute({
      sql: "ALTER TABLE quads ADD COLUMN o_direction TEXT",
    });
  } catch (error) {
    if (!(await hasDirectionColumn(connection))) throw error;
  }
}

async function hasDirectionColumn(
  connection: D1ConnectionDriver,
): Promise<boolean> {
  const { rows } = await connection.execute({ sql: HAS_DIRECTION_COLUMN });
  return rows.length > 0;
}
