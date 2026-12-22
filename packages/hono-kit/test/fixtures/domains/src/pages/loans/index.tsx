import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { loan } from "#/db/schema";
import { findBook } from "#/domains/book/index";

export type Props = { loan: typeof loan; condition: SQL };
export const GET = (c) => findBook(drizzle(c.env.DB), "1");
