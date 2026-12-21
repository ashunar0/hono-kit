import type { Context } from "hono";
import type { PageEnv } from "hono-kit";
import type { Child, FC } from "hono/jsx";

/** The layout of /account. It shows who is signed in from c.var.currentUser, which is never undefined here */
export const Layout = (
  { children, Layout: Outer }: { children?: Child; Layout: FC },
  c: Context<PageEnv>,
) => (
  <Outer>
    <header>{c.var.currentUser === null ? "signed out" : c.var.currentUser.id}</header>
    {children}
  </Outer>
);
