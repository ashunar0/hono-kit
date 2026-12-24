/**
 * Helpers for SQLite databases (Cloudflare D1, libSQL, better-sqlite3): they all report errors in SQLite's words.
 * Another database gets its own entry (hono-kit/postgres, ...), as drizzle splits sqlite-core and pg-core.
 * The one file that imports drizzle-orm: it is a peer dependency, so the app's own drizzle is used
 */
import { and, eq, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

/**
 * The column a unique constraint violation hit ("members.email"), or null when the error is not one.
 * drizzle may wrap the error, so it follows cause. Use it in the catch of a repo insert / update:
 * return a failure value per column, rethrow when it is null.
 * For a unique index over several columns, SQLite names them all ("loans.member_id, loans.book_id").
 * For an index on an expression it names the index instead, and this returns that name ("members_email_lower")
 */
export const uniqueViolationOf = (error: unknown): string | null => {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const match =
      /UNIQUE constraint failed: (?:index '([^']+)'|([\w.]+(?:, [\w.]+)*))/.exec(
        e.message,
      );
    if (match) return match[1] ?? match[2] ?? null;
  }

  return null;
};

/**
 * A fixed value in the SELECT of an `INSERT ... SELECT`, for adding a row only while something holds.
 * The column converts it as `.values()` would (a boolean to 0 / 1, a Date to its number) and gives it its name:
 * `db.insert(members).select(db.select({ id: sqlValue(members.id, id), roomId: rooms.id }).from(rooms).where(...))`
 */
export const sqlValue = <T>(column: SQLiteColumn, data: T) =>
  sql<T>`${sql.param(data, column)}`.as(column.name);

/** A drizzle table with a whole-number `version` column, the one counted up */
type VersionedTable = {
  version: unknown;
  $inferSelect: { version: number };
  $inferInsert: object;
};

/** The name of the table's primary key column (`id`, `bookId`, ...). A key over several columns has none */
type PrimaryKeyOf<T extends VersionedTable> = Extract<
  {
    [K in keyof T]: T[K] extends { _: { isPrimaryKey: true } } ? K : never;
  }[keyof T],
  keyof T["$inferSelect"]
>;

/**
 * What updateWithVersion returns: the app's drizzle query, typed with the table's rows both where await reads them
 * (then) and where db.batch reads them (`_.result`)
 */
type VersionedUpdate<Query, Row> = Omit<Query, "then" | "_"> &
  PromiseLike<Row[]> & {
    readonly _: Omit<Query extends { _: infer Info } ? Info : never, "result"> & {
      readonly result: Row[];
    };
  };

/**
 * Optimistic locking: an update that writes the row only while its version is still the one read, and counts it up.
 * `at` names the row by the table's primary key, whatever its name: `{ id, version }`, or `{ bookId, version }` for a
 * table keyed by the book. Another column, or a table whose key spans several columns, does not type-check.
 * It returns the query, not run yet, as drizzle does: `const [row] = await updateWithVersion(...)`, or put it in
 * `db.batch([...])`. No row back means no row matched: someone changed it in between, or there is no such row.
 * Tell those apart before (read the row first and answer NOT_FOUND), so no row means a conflict.
 * The version is whatever the client read (a form keeps it, as Rails' lock_version), not one read again here.
 *
 * db and table are taken by shape: drizzle's classes have private fields, so ones made by another copy of drizzle
 * (a linked hono-kit) would not match them as classes. The query's type comes from the app's own drizzle
 */
export const updateWithVersion = <
  T extends VersionedTable,
  Key extends PrimaryKeyOf<T>,
  Query,
>(
  db: {
    update(table: NoInfer<T>): {
      set(values: any): { where(condition: any): { returning(): Query } };
    };
  },
  table: T,
  at: { [K in Key]: T["$inferSelect"][K] } & { version: number },
  set: Partial<Omit<T["$inferInsert"], Key | "version">>,
): VersionedUpdate<Query, T["$inferSelect"]> => {
  const keys = Object.keys(at).filter((name) => name !== "version");
  if (keys.length !== 1)
    throw new Error(
      `updateWithVersion: name the row by its primary key and version, got ${keys.join(", ")}`,
    );
  const [key] = keys as [Key];
  const keyColumn = table[key] as SQLiteColumn;
  const version = table.version as SQLiteColumn;
  const query = db
    .update(table)
    .set({ ...set, version: sql`${version} + 1` })
    .where(and(eq(keyColumn, at[key]), eq(version, at.version)))
    .returning();
  // drizzle types the rows of a table it knows only by shape loosely; the rows are the table's
  return query as VersionedUpdate<Query, T["$inferSelect"]>;
};
