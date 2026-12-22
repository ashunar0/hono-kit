// expect: domains(imports) | A table belongs to one domain: book is book's
import { book } from "#/db/schema";

export const removeBook = (db) => db.delete(book);
