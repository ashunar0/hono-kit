/**
 * hono-kit-ui for Vite. Put it with @cloudflare/vite-plugin (or another that builds the server):
 *
 *   plugins: [honoKit(), honoKitUi(), cloudflare()]
 *
 * - Every src/**\/*.island.tsx is an island, as HonoX does with _*.island.tsx: on the server its default export is
 *   wrapped in <Island>, so a page just writes <ExpenseEditor … />. In the browser the file is left as it is.
 *   The name of an island is its path under src without .island.tsx
 * - The browser's script (client, default src/client.tsx) is built as /static/client.js, without a hash,
 *   so a layout can name it: import.meta.env.DEV ? "/src/client.tsx" : "/static/client.js"
 * - vite-plugin-hono-jsx sets up JSX, uses hono/jsx/dom in the browser, and swaps an edited island in place
 * - While developing, the page reloads when a file the server uses changes. An island, and what only islands use,
 *   is left to the browser's own update
 */
import honoJsx from "vite-plugin-hono-jsx";
import type { EnvironmentModuleNode, Plugin } from "vite";

/**
 * Whether the server uses this module outside of an island. What an island draws is replaced by the browser,
 * so a path through an island does not count; a path that reaches the top of the server does
 */
const usedByServer = (
  module: EnvironmentModuleNode,
  seen = new Set<EnvironmentModuleNode>(),
): boolean => {
  if (seen.has(module)) return false;
  seen.add(module);
  if (module.file?.endsWith(".island.tsx")) return false;
  if (module.importers.size === 0) return true;
  return [...module.importers].some((importer) => usedByServer(importer, seen));
};

export const honoKitUi = ({ client = "src/client.tsx" }: { client?: string } = {}): Plugin[] => {
  let src = "";
  const clientFile = client.replace(/^src\//, "");
  return [
    ...honoJsx(),
    {
      name: "hono-kit-ui:config",
      config: () => ({
        environments: {
          client: {
            build: {
              rollupOptions: { input: client, output: { entryFileNames: "static/client.js" } },
            },
          },
        },
      }),
    },
    {
      name: "hono-kit-ui:islands",
      configResolved(config) {
        src = `${config.root}/src/`;
      },
      transform(code, id) {
        if (!id.endsWith(".island.tsx")) return;
        // The browser runs the component itself; vitest has no environment and draws on the server
        if (this.environment?.name === "client") return;
        const found = /\nexport default ([A-Za-z_$][\w$]*);\s*$/.exec(code);
        if (!found) {
          this.error(`${id}: an island ends with "export default <Component>;"`);
        }
        // /…/app/src/components/screens/expense-editor.island.tsx → components/screens/expense-editor
        const name = id.slice(src.length).replace(/\.island\.tsx$/, "");
        return code.replace(
          found[0],
          `
import { Island as __Island } from "hono-kit-ui";
const __Wrapped = (props) => __Island({ name: ${JSON.stringify(name)}, component: ${found[1]}, props });
export default __Wrapped;
`,
        );
      },
    },
    {
      name: "hono-kit-ui:reload",
      apply: "serve",
      transform(code, id) {
        // A page may have no island, and nothing else makes it listen to the dev server
        if (this.environment.config.consumer !== "client" || id !== `${src}${clientFile}`) return;
        return `import "/@vite/client";\n${code}`;
      },
      hotUpdate({ modules, server }) {
        if (this.environment.config.consumer !== "server") return;
        if (modules.some((module) => usedByServer(module))) {
          server.environments.client.hot.send({ type: "full-reload" });
        }
      },
    },
  ];
};
