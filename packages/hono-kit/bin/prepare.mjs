/**
 * src/routes から src/routes.gen.ts を書く（`hnk prepare`、見張るなら `--watch`）。
 * routes.gen.ts は git に入れない（Void の .void/ と同じ）。install・dev・check のたびに書くので、古いまま残らない。
 * - src/routes/**\/index.ts（JSX を書くなら index.tsx）: export された GET / POST / PUT / PATCH / DELETE が 1 本ずつ endpoint になる。
 *   ディレクトリがパス、[id] は :id、[...path] は残り全部（:path{.+}）、(名前) は URL に出ない（route group）。
 *   _ で始まるファイルとディレクトリは読まない
 * - AppType: 全 endpoint の入力と応答。hc に渡す。チェーンせず、1 本ずつ & で並べる
 * - Register: src/main.ts の makeDeps を hono-kit に教える（deps と bindings の型はそこから）。アプリは書かない
 * - crons: src/crons/**\/*.ts の `export const cron = createCron({ schedule: "..." }, ...)` の一覧。名前はファイルの場所。
 *   wrangler.jsonc があれば triggers.crons と見比べ、ずれていたら止める（片方だけ直すと、黙って動かなくなるので）。
 *   wrangler.jsonc は書き換えない
 * - jobs: src/jobs/**\/*.ts の `export const job = defineJob({ name: "..." , ... })` の一覧。同じ name が 2 つあれば止める。
 *   wrangler.jsonc があれば、キューの consumer と max_retries も見る
 *
 * export は oxc-parser で読む。読めないファイルや、endpoint の無い index.ts は、黙って抜かさず理由を出して止まる
 * （抜けたことに気づけないと、AI も人も直せないので）。--watch では止まらず、壊れている間は前の生成物のまま
 */
import fs from "node:fs";
import path from "node:path";
import { parseSync } from "oxc-parser";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const filesIn = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith("_") && entry.isDirectory()) return [];
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(file) : [file];
  });

/** 値として export している名前。型の export は除く */
const valueExportsOf = (file, problems) => {
  const parsed = parseSync(file, fs.readFileSync(file, "utf8"));
  for (const error of parsed.errors) problems.push(`${file}: ${error.message}`);

  return parsed.module.staticExports
    .flatMap((e) => e.entries)
    .filter((entry) => !entry.isType)
    .flatMap((entry) => (entry.exportName.name ? [entry.exportName.name] : []));
};

/**
 * :param と catch-all の名前を揃えた形。[id] と [itemId]、[...path] と [...rest] は名前が違うだけで
 * 同じ URL を奪い合うので、同じ形として clash を見つけるために使う（catch-all とただの :param は区別したまま）
 */
const shapeOf = (p) => p.split("/").map((s) => (s.endsWith("{.+}") ? "*" : s.startsWith(":") ? ":" : s)).join("/");

/**
 * 静的な段、:param、catch-all の順。/invoices/overdue が /invoices/:id に、/files/:id/meta が /files/:path{.+} に
 * 負けないように（Hono は登録した順に試す）
 */
const rank = (p) => p.split("/").map((s) => (s.endsWith("{.+}") ? "2" : s.startsWith(":") ? "1" : `0${s}`));
const byPath = (a, b) => {
  const [x, y] = [rank(a.path), rank(b.path)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length || METHODS.indexOf(a.method) - METHODS.indexOf(b.method);
};

/**
 * ディレクトリから URL を作る。[id] は :id、[...path] は 1 段以上の残り全部で :path{.+}、
 * (名前) は見た目のまとまり（route group）で URL に出さない。
 * catch-all の下の段と、それ以外の括弧は、黙って文字どおり登録せず、理由を出して止める
 */
const routePathOf = (dir, file, problems) => {
  const parts = dir.split("/").filter(Boolean);
  const segments = parts.flatMap((segment, i) => {
    if (/^\(\w[\w-]*\)$/.test(segment)) return [];
    const param = /^\[(\w+)\]$/.exec(segment);
    if (param) return [`:${param[1]}`];
    const rest = /^\[\.\.\.(\w+)\]$/.exec(segment);
    if (rest) {
      if (i < parts.length - 1)
        problems.push(`${file}: ${segment} (catch-all) takes the rest of the path, so it must be the last segment`);
      return [`:${rest[1]}{.+}`];
    }
    if (/[[\]()]/.test(segment)) {
      problems.push(`${file}: ${segment} is not a path segment. Use [name] for a param, (name) for a group`);
    }
    return [segment];
  });
  return `/${segments.join("/")}`;
};

/** endpoint のファイルの名前。JSX を書くなら .tsx */
const ENTRY_NAMES = ["index.ts", "index.tsx"];

/** deps と bindings の型の出どころ。アプリの main.ts が makeDeps を export する */
const MAIN = "main.ts";

/** cron と job のファイル。_ で始まるものとテストは読まない（routes と同じ） */
const isEntryFile = (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !path.basename(file).startsWith("_");

/**
 * `export const <exported> = <callee>({ <key>: "..." }, ...)` の <key>。
 * export が無いか、文字列で書いていなければ、理由（missing か notLiteral）を積んで null
 */
const literalOf = (file, { exported, callee, key, missing, notLiteral }, problems) => {
  const parsed = parseSync(file, fs.readFileSync(file, "utf8"));
  for (const error of parsed.errors) problems.push(`${file}: ${error.message}`);
  const declarators = parsed.program.body.flatMap((statement) =>
    statement.type === "ExportNamedDeclaration" && statement.declaration?.type === "VariableDeclaration"
      ? statement.declaration.declarations
      : [],
  );
  const declarator = declarators.find((d) => d.id.type === "Identifier" && d.id.name === exported);
  if (!declarator) {
    problems.push(`${file}: ${missing}`);
    return null;
  }
  const call = declarator.init;
  const value =
    call?.type === "CallExpression" && call.callee.type === "Identifier" && call.callee.name === callee
      ? call.arguments[0]?.properties?.find((p) => p.key?.name === key)?.value
      : undefined;
  if (value?.type !== "Literal" || typeof value.value !== "string") {
    problems.push(`${file}: ${notLiteral}`);
    return null;
  }
  return value.value;
};

const CRON = {
  exported: "cron",
  callee: "createCron",
  key: "schedule",
  missing: 'no cron export. Write export const cron = createCron({ schedule: "0 8 * * *" }, async ({ deps, now }) => { ... })',
  notLiteral: 'write the cron as createCron({ schedule: "<a string>" }, ...), so the schedule can be compared with wrangler.jsonc',
};

/** defineJob はキューのパッケージのもの。hono-kit は依存せず、書き方だけを決める */
const JOB = {
  exported: "job",
  callee: "defineJob",
  key: "name",
  missing: 'no job export. Write export const job = defineJob({ name: "...", schema, run: async (body, { deps, now }) => { ... } })',
  notLiteral: 'write the job as defineJob({ name: "<a string>", ... }), so two jobs with one name can be found',
};

/** 同じ name の job。キューは name で job を選ぶので、片方が動かなくなる */
const duplicateJobs = (jobs) => {
  const owners = new Map();
  return jobs.flatMap(({ name, file }) => {
    const owner = owners.get(name);
    if (owner) return [`${file}: the job name "${name}" is also in ${owner}. Give each job its own name`];
    owners.set(name, file);
    return [];
  });
};

/** JSONC（コメントと末尾のカンマ）を JSON として読む。文字列の中の // や , はそのまま */
const parseJsonc = (text) =>
  JSON.parse(
    text
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match, string) => string ?? "")
      .replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (match, string, end) => string ?? end),
  );

/** キューが再実行する回数。これより少ないと、Cloudflare が途中でメッセージを消し、最後の失敗がログに残らない */
const MAX_RETRIES = 3;

/** src/crons・src/jobs と wrangler.jsonc のずれ。wrangler.jsonc が無ければ（Node）見ない */
const wranglerProblems = (src, crons, jobs) => {
  const config = path.join(src, "..", "wrangler.jsonc");
  if (!fs.existsSync(config)) return [];
  let parsed;
  try {
    parsed = parseJsonc(fs.readFileSync(config, "utf8"));
  } catch (error) {
    return [`${config}: could not read it to compare with src/crons and src/jobs (${error.message})`];
  }
  const triggers = parsed.triggers?.crons ?? [];
  const consumers = parsed.queues?.consumers ?? [];
  const declared = new Set(crons.map((c) => c.schedule));
  return [
    ...[...declared]
      .filter((schedule) => !triggers.includes(schedule))
      .map((schedule) => `${config}: "${schedule}" (src/crons) is not in triggers.crons, so it never runs. Add it`),
    ...triggers
      .filter((schedule) => !declared.has(schedule))
      .map((schedule) => `${config}: "${schedule}" in triggers.crons has no cron in src/crons. Remove it, or add the cron`),
    // どの consumer が job のものかは決められないので、条件に合うものが 1 つあればよい
    ...(jobs.length > 0 && !consumers.some((consumer) => consumer.max_retries >= MAX_RETRIES)
      ? [
          consumers.length === 0
            ? `${config}: src/jobs has jobs but queues.consumers is empty, so they never run. Add { "queue": "<name>", "max_retries": ${MAX_RETRIES} }`
            : `${config}: no consumer in queues.consumers has "max_retries": ${MAX_RETRIES} or more, so a failing job in src/jobs may be dropped without a log. Write it on the consumer that runs the jobs`,
        ]
      : []),
  ];
};

/** 生成するコード、または止める理由 */
export const generate = (src) => {
  const routesDir = path.join(src, "routes");
  const problems = [];
  const main = path.join(src, MAIN);
  if (!fs.existsSync(main))
    problems.push(`${main} is missing. It builds the app and exports makeDeps (the deps handlers read in c.var.deps)`);
  else if (!valueExportsOf(main, problems).includes("makeDeps"))
    problems.push(`${main}: no makeDeps export. Export the function that builds deps: export const makeDeps = (env: Env) => ({ ... })`);
  const files = filesIn(routesDir).sort();
  const importPath = (file) => `./${path.relative(src, file).replace(/\.tsx?$/, "")}`;

  // endpoint
  const routeFiles = files.filter((f) => ENTRY_NAMES.includes(path.basename(f)));
  // index.ts と index.tsx が同じディレクトリにあると、どちらが endpoint か決まらない
  const dirs = new Set();
  for (const file of routeFiles) {
    const dir = path.dirname(file);
    if (dirs.has(dir)) problems.push(`${dir}: both index.ts and index.tsx. Keep one`);
    dirs.add(dir);
  }
  const endpoints = routeFiles.flatMap((file, i) => {
    const dir = path.relative(routesDir, path.dirname(file)).split(path.sep).join("/");
    const routePath = routePathOf(dir, file, problems);
    const names = valueExportsOf(file, problems);

    for (const name of names) {
      const meant = METHODS.find((m) => m === name.toUpperCase());
      if (meant && meant !== name) problems.push(`${file}: export ${name} is not a method. Did you mean ${meant}?`);
    }
    const found = METHODS.filter((m) => names.includes(m));
    if (found.length === 0) problems.push(`${file}: no ${METHODS.join(" / ")} export, so it is no endpoint`);

    return found.map((method) => ({ path: routePath, method, module: `route${i}`, file }));
  });
  // 1 つの URL は 1 つの index.ts。group を外した結果ぶつかったら、[id] と [itemId] のように param 名だけ
  // 違う場合も同じ URL なので、形で比べて止める
  const owners = new Map();
  const clashes = new Set();
  for (const e of endpoints) {
    const shape = shapeOf(e.path);
    const owner = owners.get(shape);
    if (!owner) owners.set(shape, { file: e.file, path: e.path });
    // 同じディレクトリの index.ts と index.tsx は上で止めている
    else if (owner.file !== e.file && path.dirname(owner.file) !== path.dirname(e.file)) {
      const also = owner.path === e.path ? owner.file : `${owner.path} in ${owner.file}`;
      clashes.add(`${e.file}: ${e.path} is also ${also}. One URL, one index file`);
    }
  }
  problems.push(...clashes);
  endpoints.sort(byPath);

  const cronsDir = path.join(src, "crons");
  const cronFiles = fs.existsSync(cronsDir) ? filesIn(cronsDir).filter(isEntryFile).sort() : [];
  const crons = cronFiles.flatMap((file, i) => {
    const schedule = literalOf(file, CRON, problems);
    const name = path.relative(cronsDir, file).replace(/\.tsx?$/, "").split(path.sep).join("/");
    return schedule === null ? [] : [{ name, schedule, module: `cron${i}` }];
  });

  const jobsDir = path.join(src, "jobs");
  const jobFiles = fs.existsSync(jobsDir) ? filesIn(jobsDir).filter(isEntryFile).sort() : [];
  const jobs = jobFiles.flatMap((file, i) => {
    const name = literalOf(file, JOB, problems);
    return name === null ? [] : [{ name, file, module: `job${i}` }];
  });
  problems.push(...duplicateJobs(jobs), ...wranglerProblems(src, crons, jobs));

  if (problems.length > 0) return { problems };

  const schemas = endpoints.map(
    (e) => `EndpointSchema<"${e.method.toLowerCase()}", "${e.path}", typeof ${e.module}.${e.method}>`,
  );
  const lines = [
    "// Generated by `hnk prepare` from src/routes. Do not edit; run `pnpm hnk prepare`",
    'import type { Hono } from "hono";',
    'import type { makeDeps } from "./main";',
    `import { registerEndpoint${endpoints.length > 0 ? ", type EndpointSchema" : ""} } from "hono-kit";`,
    ...routeFiles.map((file, i) => `import * as route${i} from "${importPath(file)}";`),
    ...cronFiles.map((file, i) => `import * as cron${i} from "${importPath(file)}";`),
    ...jobFiles.map((file, i) => `import * as job${i} from "${importPath(file)}";`),
    "",
    "/** Every endpoint, static paths first. buildApp calls this once, after its middleware */",
    `export const registerRoutes = (${endpoints.length > 0 ? "app" : "_app"}: Parameters<typeof registerEndpoint>[0]) => {`,
    ...endpoints.map((e) => `  registerEndpoint(app, "${e.method}", "${e.path}", ${e.module}.${e.method});`),
    "};",
    "",
    "/** Every endpoint's input and responses. hc<AppType>(url) gives a typed client */",
    `export type AppType = Hono<{},${schemas.length > 0 ? `\n  ${schemas.join("\n  & ")}\n` : " {}"}>;`,
    "",
    "/** Every cron in src/crons, named by its file. createWorker({ crons }) on Workers, startCrons(crons) from hono-kit-node on Node */",
    `export const crons = [${crons.map((c) => `\n  { name: "${c.name}", ...${c.module}.cron },`).join("")}${crons.length > 0 ? "\n" : ""}];`,
    "",
    "/** Every job in src/jobs. Pass it to the queue's consumer */",
    `export const jobs = [${jobs.map((j) => `${j.module}.job`).join(", ")}];`,
    "",
    "/** Tells hono-kit the app's deps and bindings, from makeDeps in src/main.ts */",
    'declare module "hono-kit" {',
    "  interface Register {",
    "    makeDeps: typeof makeDeps;",
    "  }",
    "}",
    "",
  ];

  return { code: lines.join("\n") };
};

/** 中身が変わったときだけ書く。保存のたびに routes.gen.ts を触らないように。hono-kit/vite も使う */
export const writeRoutes = (src) => {
  const out = path.join(src, "routes.gen.ts");
  const result = generate(src);
  if ("problems" in result) {
    console.error(`✗ ${out} not written:\n${result.problems.map((p) => `  ${p}`).join("\n")}`);
    return false;
  }
  if (!fs.existsSync(out) || fs.readFileSync(out, "utf8") !== result.code) {
    fs.writeFileSync(out, result.code);
    console.log(`✓ ${out} written`);
  }
  return true;
};

export const prepare = ({ watch }) => {
  const src = "src";
  if (!fs.existsSync(path.join(src, "routes"))) {
    console.error("✗ Run this at the app root (where src/routes is)");
    process.exit(1);
  }
  if (!watch) {
    if (!writeRoutes(src)) process.exit(1);
    return;
  }
  writeRoutes(src);
  let timer;
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(() => writeRoutes(src), 50);
  };
  // crons と jobs は無い間は見張れないので、src ごと見て、この 3 つの変更だけ拾う
  const watched = ["routes", "crons", "jobs"].map((dir) => path.join(src, dir));
  fs.watch(src, { recursive: true }, (_, file) => {
    if (file && watched.some((dir) => path.join(src, file).startsWith(dir))) again();
  });
  if (fs.existsSync("wrangler.jsonc")) fs.watch("wrangler.jsonc", again);
  console.log(`watching ${watched.join(", ")}`);
};
