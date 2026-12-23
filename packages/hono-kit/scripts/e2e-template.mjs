/**
 * 雛形の通し確認。雛形（workers・node）ごとに、空のディレクトリに hnk init → e2e-src/ を src に写す → pnpm install（postinstall で hnk prepare）→ typecheck → db:generate → pnpm check を通し、最後に lint が違反を止めるかを見る。
 * テンプレートは別々のファイルだが、組み合わせて初めて型・lint・テストが通る。それをここで守る。
 * 使い方: node scripts/e2e-template.mjs [--packed]
 *   既定は手元の hono-kit を link: でつなぐ。--packed は pnpm pack した tgz を展開し、その中の CLI と dist で通す（npm に出す物そのもの）
 *   node では Workers でしか動かないもの（cloudflare: や hono-kit/worker を import するファイル）を、
 *   workers では Node でしか動かないもの（hono-kit-node を import するファイル）を写さない
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const packed = args.includes("--packed");

// シンボリックリンクを解いておく（/var → /private/var のような所で、pnpm の解決がずれないように）
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hnk-e2e-")));

const run = (command, args, cwd, env) => {
  console.log(`\n$ ${[command, ...args].join(" ")}`);
  const { status } = spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  if (status !== 0) {
    console.error(`\n失敗: ${command} ${args.join(" ")}（${cwd}）`);
    process.exit(1);
  }
};

let cli = path.join(root, "bin/hnk.mjs");
let spec = `link:${fs.realpathSync(root)}`;
const nodeRoot = path.join(root, "../hono-kit-node");
let nodeSpec = `link:${fs.realpathSync(nodeRoot)}`;
if (packed) {
  run("pnpm", ["pack", "--pack-destination", dir], root);
  const tgz = fs.readdirSync(dir).find((f) => f.endsWith(".tgz"));
  run("tar", ["xzf", tgz], dir);
  cli = path.join(dir, "package/bin/hnk.mjs");
  spec = `file:${path.join(dir, tgz)}`;
  const nodeDir = path.join(dir, "node");
  fs.mkdirSync(nodeDir);
  run("pnpm", ["pack", "--pack-destination", nodeDir], nodeRoot);
  nodeSpec = `file:${path.join(nodeDir, fs.readdirSync(nodeDir).find((f) => f.endsWith(".tgz")))}`;
}

/**
 * 型情報を使う lint が動いていること。設定やパッケージが欠けると、違反があっても何も出ずに通ってしまう。
 * e2e-lint/violations.ts を src に置き、`// expect: <ルール>` の次の行に、そのルールのエラーが出るかを見る
 */
const expectLintErrors = (app) => {
  const file = path.join(app, "src/violations.ts");
  fs.copyFileSync(path.join(root, "scripts/e2e-lint/violations.ts"), file);
  const args = ["exec", "oxlint", "--format", "json", "src/violations.ts"];
  console.log(`\n$ pnpm ${args.join(" ")}`);
  const { stdout, stderr } = spawnSync("pnpm", args, { cwd: app, encoding: "utf8" });
  const expected = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line, i) => {
      const rule = line.match(/\/\/ expect: (.+)$/)?.[1];
      return rule === undefined ? [] : [`${i + 2}: ${rule}`];
    });
  let found = [];
  try {
    found = JSON.parse(stdout)
      .diagnostics.filter((d) => d.severity === "error")
      .map((d) => `${d.labels[0].span.line}: ${d.code}`)
      .sort((a, b) => parseInt(a) - parseInt(b));
  } catch {
    // JSON でなければ oxlint 自体が動いていない。下で出力ごと落とす
  }
  fs.rmSync(file);
  if (expected.length === 0 || found.join("\n") !== expected.join("\n")) {
    console.error(`\n失敗: lint のエラーが違う（${app}）\n期待: ${expected}\n実際: ${found}\n${stdout}${stderr}`);
    process.exit(1);
  }
};

/** その雛形では動かないファイル。node なら Workers のもの、workers なら Node のもの */
const notFor = {
  workers: /from "hono-kit-node"/,
  node: /from "(cloudflare:[\w-]+|hono-kit\/worker)"/,
};

for (const template of ["workers", "node"]) {
  const app = path.join(dir, `demo-${template}`);
  const fits = (file) =>
    fs.statSync(file).isDirectory() || !notFor[template].test(fs.readFileSync(file, "utf8"));

  run("node", [cli, "init", app, "--template", template], dir, { HNK_SPEC: spec, HNK_NODE_SPEC: nodeSpec });
  // 作ったばかりの雛形が、そのままで通ること（create → install → check が最初に打つもの）。
  // 下で書き足したものは prettier --write で整えるので、雛形の書式の崩れはここでしか見えない
  run("pnpm", ["install"], app);
  // postinstall の hnk prepare で routes.gen.ts ができ、prepare を手で打たなくても型が通る
  run("pnpm", ["typecheck"], app);
  run("pnpm", ["check"], app);
  // アプリを書いた体で、テーブル（db/schema.ts）・route・型のテスト（*.typetest.ts。宣言と handler・client の型が
  // 合っているか）を写す。tsc が src の中を全部見るので、置くだけで確かめられる
  fs.cpSync(path.join(root, "scripts/e2e-src"), path.join(app, "src"), { recursive: true, filter: fits });
  // 動かしたときの振る舞い（リダイレクトの行き先など）は、雛形の test/ の隣に置いて pnpm check のテストで回す
  fs.cpSync(path.join(root, "scripts/e2e-test"), path.join(app, "test"), { recursive: true, filter: fits });
  // 写した cron（src/crons/heartbeat.ts）を、workers では wrangler.jsonc にも書く。書かないと hnk prepare が止める
  if (template === "workers") {
    const wrangler = path.join(app, "wrangler.jsonc");
    const text = fs.readFileSync(wrangler, "utf8");
    fs.writeFileSync(wrangler, text.replace(/\n}\s*$/, '\n  "triggers": { "crons": ["0 8 * * *"] },\n}\n'));
  }
  // e2e-src は非推奨の createEndpoint も確かめるので、それだけ no-deprecated から外す
  const oxlintrc = path.join(app, ".oxlintrc.json");
  const lintConfig = JSON.parse(fs.readFileSync(oxlintrc, "utf8"));
  lintConfig.rules["typescript/no-deprecated"] = [
    "error",
    { allow: [{ from: "package", name: "createEndpoint", package: "hono-kit" }] },
  ];
  fs.writeFileSync(oxlintrc, JSON.stringify(lintConfig, null, 2));
  // テストが request に渡す bindings。workers は D1 の入った env、node は無し
  fs.copyFileSync(path.join(root, `scripts/e2e-env/${template}.ts`), path.join(app, "test/bindings.ts"));
  // 依存は増えていないので、install をし直すと postinstall が走らない。写した route は prepare で拾う
  run("pnpm", ["hnk", "prepare"], app);
  run("pnpm", ["typecheck"], app);
  run("pnpm", ["db:generate"], app);
  run("pnpm", ["exec", "prettier", "--write", "."], app);
  run("pnpm", ["check"], app);
  expectLintErrors(app);
  console.log(`\n${template} は通った（${app}）`);
}
