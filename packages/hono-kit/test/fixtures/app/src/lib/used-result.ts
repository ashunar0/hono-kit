import { err, ok } from "hono-kit";

// The value is returned, kept or passed on. No diagnostics
export const check = (c) => {
  if (c.closed) return err("FORBIDDEN");
  const failed = err("A");
  c.log(err("B"));
  if (c.open) return c.empty ? failed : ok(1);
  return c.missing && err("C");
};
export const arrow = () => err("D");

// Another function under the same name, inside a file that imports hono-kit's
export const reported = (err: (code: string) => void) => {
  err("E");
};
