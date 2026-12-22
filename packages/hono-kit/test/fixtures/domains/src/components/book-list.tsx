import type { FoundBook } from "#/queries/searchBooks";

export const BookList = (props: { books: FoundBook[] }) => <p>{props.books.length}</p>;
