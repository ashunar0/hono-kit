import { eq } from "drizzle-orm";
import { book } from "#/db/schema";

export const findBook = (db, id: string) => db.select().from(book).where(eq(book.id, id));
