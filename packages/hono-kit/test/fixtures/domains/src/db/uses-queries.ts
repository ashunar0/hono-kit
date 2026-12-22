// expect: domains(imports) | Only an entry point (a route, a page, a cron) calls src/queries
import { searchBooks } from "#/queries/searchBooks";

export const search = searchBooks;
