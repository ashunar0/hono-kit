/**
 * ok の型。型引数に const を付けると、戻り値の型を書かない関数の配列が readonly になり、応答の形と合わなくなる（下の found）。
 * リテラルを保つのは、handler の中で直接返すときと、as const を書いたとき
 */
import { allowAnonymous, createHandler, err, mapOk, NotFound, ok, type Result } from "hono-kit";
import { z } from "zod";

const done = z.object({ ok: z.literal(true) });

// 変数に入れるときは as const が要る
export const deleted = ok({ ok: true } as const);
createHandler({ auth: allowAnonymous, response: { 200: done } }, () => deleted);
createHandler({ auth: allowAnonymous, response: { 200: done } }, async () => ok({ ok: true }));

// 配列をその場で書いても、readonly にならずに返せる
const list = z.object({ items: z.array(z.object({ id: z.string() })) });
createHandler({ auth: allowAnonymous, response: { 200: list } }, async () => ok({ items: [{ id: "a" }] }));
createHandler({ auth: allowAnonymous, response: { 200: list } }, () => ok({ items: [] }));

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
  { auth: allowAnonymous, response: { 200: list, 404: { code: "EMPTY", message: "Empty" } } },
  async () => found("a"),
);

// mapOk: 成功の値だけを変え、失敗はそのまま。宣言していない失敗は、mapOk を通しても返せない
const item = (id: string) => ({ items: [{ id }] });
const lookUp = async (id: string) => (id === "" ? err(NotFound.code) : ok(id));
createHandler({ auth: allowAnonymous, response: { 200: list, 404: NotFound } }, async () => mapOk(await lookUp("a"), item));
createHandler(
  { auth: allowAnonymous, response: { 200: list } },
  // @ts-expect-error NOT_FOUND を response に書いていない
  async () => mapOk(await lookUp("a"), item),
);
// 失敗のない Result は、失敗の宣言がなくても返せる
createHandler({ auth: allowAnonymous, response: { 200: list } }, () => mapOk(ok("a"), item));
mapOk(err("EMPTY") as Result<string, "EMPTY">, (id) => id.length) satisfies Result<number, "EMPTY">;
// 2 つの処理の失敗を合わせた Result は、err が 2 つある union になる
const either = async (id: string) => {
  const first: Result<string, "NOT_FOUND"> = await Promise.resolve(id === "" ? err("NOT_FOUND") : ok(id));
  if (!first.ok) return first;
  return first.value === "x" ? err("EMPTY") : ok(first.value);
};
export const joined = async () => mapOk(await either("a"), item) satisfies Result<{ items: { id: string }[] }, "NOT_FOUND" | "EMPTY">;

// result.ok で絞り込める
export const narrowed = async (id: string) => {
  const result = await promised(id);
  if (!result.ok) return result.error satisfies "EMPTY";
  // @ts-expect-error 成功には error がない
  void result.error;
  return result.value satisfies Item;
};
// Result は ok() と err() だけが作る。手で書いた object には目印がない
// @ts-expect-error ok() を使う
export const byHand: Result<string, never> = { ok: true, value: "a" };
