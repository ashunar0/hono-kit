import { BookList } from "#/components/book-list";
import { searchBooks } from "#/queries/searchBooks";

export const GET = (db) => <BookList books={searchBooks(db)} />;
