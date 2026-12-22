// expect: domains(imports) | Only an entry point calls src/queries
import type { FoundBook } from "#/queries/searchBooks";

export const idOf = (found: FoundBook) => found.id;
