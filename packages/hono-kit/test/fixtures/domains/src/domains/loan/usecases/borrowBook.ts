// expect: domains(imports) | Only an entry point calls src/queries: a domain decides from its own queries
import { searchBooks } from "#/queries/searchBooks";

export const borrowBook = (db) => searchBooks(db);
