/**
 * 型情報を使う lint が止める書き方。e2e-template.mjs が src に置いて、エラーになることを確かめる
 */
import { eq } from "drizzle-orm";
import type { DepsVariables } from "hono-kit";
import { createMiddleware } from "hono/factory";
import { notesTable } from "#/db/schema";

const save = async () => {};

export const forgetsAwait = () => {
  // expect: typescript(no-floating-promises)
  save();
};

export const forgetsAwaitOnQuery = ({ db }: DepsVariables["deps"]) => {
  // expect: typescript(no-floating-promises)
  db.delete(notesTable).where(eq(notesTable.id, "x"));
};

// expect: typescript(no-deprecated)
export const usesDeprecated = createMiddleware<{ Variables: {} }>(async (_c, next) => next());
