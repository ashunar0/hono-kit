// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return err(...)
// expect: hnk(no-unused-result) | Write return ok(...)
import { err, err as failed, ok } from "hono-kit";

export const check = async (c) => {
  if (c.closed) err("FORBIDDEN");
  c.closed && err("FORBIDDEN");
  c.closed ? err("A") : undefined;
  void err("FORBIDDEN");
  (err("A"), c.next());
  await err("FORBIDDEN");
  failed("FORBIDDEN");
  ok(1);
};
