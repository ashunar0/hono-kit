/**
 * Vite で起動するアプリ用のプラグイン。アプリの vite.config.ts で `plugins: [honoKit()]` として読み込む。
 * dev と build の前に src/routes.gen.ts（src/pages があれば src/pages.gen.ts も）を書き、dev のあいだは src/routes・src/pages・src/crons・src/jobs・wrangler.jsonc・cloudflare.config.ts が変われば書き直す（hnk prepare --watch の代わり）。
 * Vite を通さずに起動するアプリ（wrangler dev、bun --hot、tsx）は CLI の hnk prepare を使う
 */
import path from "node:path";
import { CLOUDFLARE_CONFIG, writeRoutes } from "../bin/prepare.mjs";

export const honoKit = () => {
  let src;
  let watched;
  let configs;
  let command;
  return {
    name: "hono-kit",
    configResolved(config) {
      src = path.join(config.root, "src");
      watched = ["routes", "pages", "crons", "jobs"].map((dir) => path.join(src, dir) + path.sep);
      configs = ["wrangler.jsonc", CLOUDFLARE_CONFIG].map((file) => path.join(config.root, file));
      command = config.command;
    },
    // build では止める（壊れた routes.gen.ts のまま出さない）。dev では理由を出して前の生成物のまま続ける
    async buildStart() {
      if (!(await writeRoutes(src)) && command === "build") this.error("src/routes.gen.ts not written (see above)");
    },
    configureServer(server) {
      const rewrite = (file) => {
        if (watched.some((dir) => file.startsWith(dir)) || configs.includes(file)) writeRoutes(src);
      };
      for (const event of ["add", "unlink", "change"]) server.watcher.on(event, rewrite);
    },
  };
};
