// expect: domains(queries-read-only) | src/queries/writes.ts may not write. src/queries only reads
// expect: domains(queries-read-only) | src/queries/writes.ts may not write. src/queries only reads
// expect: domains(queries-read-only) | src/queries/writes.ts may not write. src/queries only reads
// expect: domains(queries-read-only) | src/queries/writes.ts may not write. src/queries only reads
// expect: domains(queries-read-only) | src/queries/writes.ts may not write. src/queries only reads
import { sql } from "drizzle-orm";
import { book as books, loan } from "#/db/schema";
import * as schema from "#/db/schema";

export const byTable = (conn) => [
  conn.insert(books).values({ id: "1" }),
  conn.update(schema.loan).set({ returnedAt: null }),
  conn.delete(loan),
];
export const byDb = (db, table) => db.delete(table);
export const bySql = (db) => db.run(sql`DELETE FROM book`);
