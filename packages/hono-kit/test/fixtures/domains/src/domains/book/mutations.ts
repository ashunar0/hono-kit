import { book } from "#/db/schema";

export const insertBook = (db, id: string) => db.insert(book).values({ id });
