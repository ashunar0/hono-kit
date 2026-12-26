/**
 * 雛形の lint が止める書き方（型情報を使うものと、hono-kit のルールが有効なこと）。e2e-template.mjs が src に置いて、エラーになることを確かめる
 */
import { eq } from "drizzle-orm";
import { err, guard, Forbidden, type DepsVariables } from "hono-kit";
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

export const forgetsReturn = guard({ 403: Forbidden }, (c) => {
  // expect: hnk(no-unused-result)
  if (c.req.query("closed") !== undefined) err(Forbidden.code);
});
