import { sqliteTable, text } from "drizzle-orm/sqlite-core";

// ── book ──
export const book = sqliteTable("book", { id: text().primaryKey() });

// ── loan ──
export const loan = sqliteTable("loan", { bookId: text(), returnedAt: text() });
