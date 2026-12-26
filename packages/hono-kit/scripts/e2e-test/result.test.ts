import { err, mapOk, ok } from "hono-kit";
import { expect, it } from "vitest";

it("equals a plain object in a test, and shows as one in JSON", () => {
  expect(ok(1)).toEqual({ ok: true, value: 1 });
  expect(err("X")).toStrictEqual({ ok: false, error: "X" });
  expect(ok(1)).not.toEqual(ok(2));
  expect(JSON.stringify(err("X"))).toBe('{"ok":false,"error":"X"}');
});

it("mapOk changes the value of an ok and leaves an err as it is", () => {
  expect(mapOk(ok(1), (n) => n + 1)).toEqual(ok(2));
  expect(mapOk(err("X"), () => 1)).toEqual(err("X"));
});
