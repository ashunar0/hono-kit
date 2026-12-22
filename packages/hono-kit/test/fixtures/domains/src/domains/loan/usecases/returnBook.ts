import type { DrizzleD1Database } from "drizzle-orm/d1";
import { onLoan } from "../queries";

export const returnBook = (db: DrizzleD1Database) => [db, onLoan()];
