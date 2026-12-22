import { findBook } from "#/domains/book/index";
import { searchBooks } from "#/queries/searchBooks";

export const GET = [findBook, searchBooks];
