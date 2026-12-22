// expect: domains(imports) | may not import #/domains/book/index. src/queries reads the tables itself (JOIN)
// expect: domains(imports) | may not import #/domains/book/mutations. src/queries reads the tables itself (JOIN)
// expect: domains(imports) | may not import #/domains/book/usecases/addBook. src/queries reads the tables itself (JOIN)
// expect: domains(imports) | may not import #/components/book-list. src/queries only reads
// expect: domains(imports) | Nothing outside src/routes imports a route
import { findBook } from "#/domains/book/index";
import { insertBook } from "#/domains/book/mutations";
import { addBook } from "#/domains/book/usecases/addBook";
import { BookList } from "#/components/book-list";
import { GET } from "#/routes/books/index";

export const all = [findBook, insertBook, addBook, BookList, GET];
