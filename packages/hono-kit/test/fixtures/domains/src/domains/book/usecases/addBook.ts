import { insertBook } from "../mutations";

export const addBook = (db, id: string) => insertBook(db, id);
