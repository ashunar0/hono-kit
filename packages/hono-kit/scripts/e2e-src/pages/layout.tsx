import type { Child } from "hono/jsx";

/** The layout of every page. jsxRenderer writes <!DOCTYPE html>, so it is not written here */
export const Layout = ({ children }: { children?: Child }) => (
  <html>
    <body>{children}</body>
  </html>
);
