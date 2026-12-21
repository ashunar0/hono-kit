import { expect, it } from "vitest";
import { href } from "#/pages.gen";

it("fills the params in, encoded", () => {
  expect(href("/")).toBe("/");
  expect(href("/members/:id", { id: "a b/c" })).toBe("/members/a%20b%2Fc");
});
