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
 * - JSX is hono/jsx (Vite does not read tsconfig's jsxImportSource), and hono is one copy (dedupe)
 * - In the browser hono/jsx is hono/jsx/dom, so the code that renders to a string is not sent
 * - While developing, the page reloads when a file the server uses changes. An island, and what only islands use,
 *   is left to the browser's own update
 */
import type { EnvironmentModuleNode, Plugin } from "vite";

const BROWSER_JSX: Record<string, string> = {
  "hono/jsx": "hono/jsx/dom",
  "hono/jsx/jsx-runtime": "hono/jsx/dom/jsx-runtime",
  "hono/jsx/jsx-dev-runtime": "hono/jsx/dom/jsx-dev-runtime",
};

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
    {
      name: "hono-kit-ui:config",
      config: () => ({
        oxc: { jsx: { importSource: "hono/jsx" } },
        resolve: { dedupe: ["hono"] },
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
      name: "hono-kit-ui:browser-jsx",
      enforce: "pre",
      resolveId(id, importer, options) {
        const target = BROWSER_JSX[id];
        if (target === undefined || this.environment.config.consumer !== "client") return;
        return this.resolve(target, importer, { ...options, skipSelf: true });
      },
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
