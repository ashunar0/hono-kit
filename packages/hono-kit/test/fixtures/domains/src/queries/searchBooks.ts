import { and, eq, isNull, sql } from "drizzle-orm";
import { book, loan } from "#/db/schema";
import { PAGE_SIZE } from "#/domains/book/rules";
import { onLoan } from "#/domains/loan/queries";
import { like } from "#/lib/like";

export type FoundBook = { id: string };

/** 複数のドメインの表を JOIN して読む。Set の delete や SQL の replace() は書き込みではない */
export const searchBooks = (db) => {
  const columns = new Set(["id"]);
  columns.delete("id");
  return db
    .select({ id: book.id, plain: sql`replace(${book.id}, '-', '')` })
    .from(book)
    .leftJoin(loan, and(eq(loan.bookId, book.id), onLoan()))
    .where(and(isNull(loan.bookId), like(book.id)))
    .limit(PAGE_SIZE);
};
