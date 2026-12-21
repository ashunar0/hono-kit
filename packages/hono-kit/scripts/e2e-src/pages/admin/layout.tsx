import type { Child, FC } from "hono/jsx";

/** The layout of /admin. Hono passes the outer layout as Layout, and this one is drawn inside it */
export const Layout = ({ children, Layout: Outer }: { children?: Child; Layout: FC }) => (
  <Outer>
    <nav>admin</nav>
    {children}
  </Outer>
);
