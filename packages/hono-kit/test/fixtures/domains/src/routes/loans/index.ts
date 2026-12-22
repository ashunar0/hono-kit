import { drizzle } from "drizzle-orm/d1";
import { findBook } from "#/domains/book/index";

export const GET = (c) => findBook(drizzle(c.env.DB), "1");
