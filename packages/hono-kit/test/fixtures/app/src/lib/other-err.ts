import { err } from "./console";

// Not hono-kit's err. No diagnostics
export const log = () => {
  err("A");
};
