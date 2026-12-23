/**
 * ok の型。型引数に const を付けると、戻り値の型を書かない関数の配列が readonly になり、応答の形と合わなくなる（下の found）。
 * リテラルを保つのは、handler の中で直接返すときと、as const を書いたとき
 */
import { allowAnonymous, createHandler, err, ok, type Result } from "hono-kit";
import { z } from "zod";

const done = z.object({ ok: z.literal(true) });

// 変数に入れるときは as const が要る
export const deleted = ok({ ok: true } as const);
createHandler({ auth: allowAnonymous, response: done }, () => deleted);
createHandler({ auth: allowAnonymous, response: done }, async () => ok({ ok: true }));

// 配列をその場で書いても、readonly にならずに返せる
const list = z.object({ items: z.array(z.object({ id: z.string() })) });
createHandler({ auth: allowAnonymous, response: list }, async () => ok({ items: [{ id: "a" }] }));
createHandler({ auth: allowAnonymous, response: list }, () => ok({ items: [] }));

type Item = { id: string; tags: string[] };
export const declared = (id: string): Result<Item[], "EMPTY"> =>
  id === "" ? err("EMPTY") : ok([{ id, tags: ["x"] }]);
export const promised = async (id: string): Promise<Result<Item, "EMPTY">> => {
  if (id === "") return err("EMPTY");
  return ok({ id, tags: ["x"] });
};

// 戻り値の型を書かない関数の結果を、応答として返す
const found = async (id: string) => (id === "" ? err("EMPTY") : ok({ items: [{ id }] }));
createHandler(
  { auth: allowAnonymous, response: list, failures: [{ code: "EMPTY", kind: "notFound", message: "Empty" }] },
  async () => found("a"),
);
