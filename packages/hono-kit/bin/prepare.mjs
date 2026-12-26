/**
 * src/routes と src/pages から src/routes.gen.ts（と src/pages.gen.ts）を書く（`hnk prepare`、見張るなら `--watch`）。
 * routes.gen.ts は git に入れない（Void の .void/ と同じ）。install・dev・check のたびに書くので、古いまま残らない。
 * - src/routes/**\/index.ts（JSX を書くなら index.tsx）: export された GET / POST / PUT / PATCH / DELETE が 1 本ずつ endpoint になる。
 *   ディレクトリがパス、[id] は :id、[...path] は残り全部（:path{.+}）、(名前) は URL に出ない（route group）。
 *   _ で始まるファイルとディレクトリは読まない
 * - src/pages/**\/index.ts（.tsx）: ページ。URL の規則は src/routes と同じで、export されたメソッドを 1 本ずつ登録する。
 *   ページとルートで URL がぶつかったら止める
 *   - layout.tsx: export された Layout を、浅い順に app.use(そのディレクトリ/*, jsxRenderer(Layout)) で登録する
 *   - _not-found.tsx（直下だけ）: export された handler（c.render まで書く）を、どこにも当たらない URL のページにする。
 *     ステータスの 404 は生成側が書く。src/routes の一番上の段（/api など）の下は、今までどおり JSON の 404
 *     ページの guard が動かないので、その前に optionalAuth と同じく currentUser を設定する（レイアウトが読む）。
 *     deps に sessionUser のないアプリでは null
 *   - src/pages.gen.ts: ページの URL の型（Pages）と href。ブラウザからも読むので、サーバーのものは import しない
 * - AppType: src/routes の全 endpoint の入力と応答（ページは入らない）。hc に渡す。チェーンせず、1 本ずつ & で並べる
 * - Register: src/main.ts の makeDeps を hono-kit に教える（deps と bindings の型はそこから）。アプリは書かない
 * - crons: src/crons/**\/*.ts の `export const cron = createCron({ schedule: "..." }, ...)` の一覧。名前はファイルの場所。
 *   Worker の設定（wrangler.jsonc、cloudflare.config.ts）があれば見比べ、ずれていたら止める（片方だけ直すと、黙って動かなくなるので）。
 *   設定は書き換えない。cloudflare.config.ts を読み込めないときは止めずに、見比べていないことを警告する
 * - jobs: src/jobs/**\/*.ts の `export const job = defineJob({ name: "..." , ... })` の一覧。同じ name が 2 つあれば止める。
 *   Worker の設定があれば、キューの consumer と再実行の回数も見る
 *
 * export は oxc-parser で読む。読めないファイルや、endpoint の無い index.ts は、黙って抜かさず理由を出して止まる
 * （抜けたことに気づけないと、AI も人も直せないので）。--watch では止まらず、壊れている間は前の生成物のまま
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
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
  notLiteral: 'write the cron as createCron({ schedule: "<a string>" }, ...), so the schedule can be compared with the Worker\'s config',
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

/**
 * src/crons・src/jobs と、Worker の設定のずれ。schedules と retries（consumer ごとの再実行の回数）は設定から読んだもの。
 * 設定の書き方はファイルで違うので、直し方の文言は say で受け取る
 */
const triggerProblems = ({ file, schedules, retries, say }, crons, jobs) => {
  const declared = new Set(crons.map((c) => c.schedule));
  return [
    ...[...declared]
      .filter((schedule) => !schedules.includes(schedule))
      .map((schedule) => `${file}: ${say.missing(schedule)}`),
    ...schedules.filter((schedule) => !declared.has(schedule)).map((schedule) => `${file}: ${say.extra(schedule)}`),
    // どの consumer が job のものかは決められないので、条件に合うものが 1 つあればよい
    ...(jobs.length > 0 && !retries.some((count) => count >= MAX_RETRIES)
      ? [`${file}: ${retries.length === 0 ? say.noConsumer : say.fewRetries}`]
      : []),
  ];
};

const WRANGLER = "wrangler.jsonc";

/** wrangler.jsonc のずれ。無ければ（Node、cloudflare.config.ts のアプリ）見ない */
const wranglerProblems = (src, crons, jobs) => {
  const file = path.join(src, "..", WRANGLER);
  if (!fs.existsSync(file)) return [];
  let parsed;
  try {
    parsed = parseJsonc(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return [`${file}: could not read it to compare with src/crons and src/jobs (${error.message})`];
  }
  const config = {
    file,
    schedules: parsed.triggers?.crons ?? [],
    retries: (parsed.queues?.consumers ?? []).map((consumer) => consumer.max_retries),
    say: {
      missing: (schedule) => `"${schedule}" (src/crons) is not in triggers.crons, so it never runs. Add it`,
      extra: (schedule) => `"${schedule}" in triggers.crons has no cron in src/crons. Remove it, or add the cron`,
      noConsumer: `src/jobs has jobs but queues.consumers is empty, so they never run. Add { "queue": "<name>", "max_retries": ${MAX_RETRIES} }`,
      fewRetries: `no consumer in queues.consumers has "max_retries": ${MAX_RETRIES} or more, so a failing job in src/jobs may be dropped without a log. Write it on the consumer that runs the jobs`,
    },
  };
  return triggerProblems(config, crons, jobs);
};

/** cf と @cloudflare/vite-plugin が読む Worker の設定。名前は固定で、アプリの直下に置く */
export const CLOUDFLARE_CONFIG = "cloudflare.config.ts";

/** from のファイルから見える node_modules にある、パッケージのディレクトリ。無ければ undefined */
const packageDirOf = (name, from) =>
  createRequire(from)
    .resolve.paths(name)
    .map((dir) => path.join(dir, name))
    .find((dir) => fs.existsSync(path.join(dir, "package.json")));

/**
 * アプリの cloudflare.config.ts の triggers。TypeScript のプログラム（関数でも書ける）なので、文字列や AST では読まず、
 * cf と @cloudflare/vite-plugin が使う @cloudflare/config に読み込ませる。hono-kit の依存には足さず、アプリに入っている
 * cf のものを借りる（設定が import する cf/config と同じバージョンになる）。
 * mode で triggers を変えるアプリもあるので、いつも本番（production）の値で見る
 */
const loadCloudflareTriggers = async (file) => {
  const cf = packageDirOf("cf", file);
  const dir = packageDirOf("@cloudflare/config", cf ? path.join(fs.realpathSync(cf), "package.json") : file);
  if (!dir) throw new Error("the package cf is not installed");
  const { exports } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  // import だけに公開されたパッケージで、require.resolve では場所がわからない
  const { loadAndParseConfig } = await import(pathToFileURL(path.join(dir, exports["."].import)).href);
  const { config } = await loadAndParseConfig(file, { isPreview: false, mode: "production" });
  return config.worker?.triggers ?? [];
};

/**
 * cloudflare.config.ts から、見比べるものを読む。
 * 読み込みは設定のプログラムを動かすので、環境変数が無いなど、宣言のずれと関係ない理由でも失敗する。
 * install まで止めないよう、失敗は problems ではなく、見比べていないという警告にする
 */
const readCloudflareConfig = async (file) => {
  let triggers;
  try {
    triggers = await loadCloudflareTriggers(file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { warning: `${file}: could not load it, so its triggers were NOT compared with src/crons and src/jobs (${reason})` };
  }
  return {
    file,
    schedules: triggers.filter((t) => t.type === "scheduled").map((t) => t.schedule),
    retries: triggers.filter((t) => t.type === "queue").map((t) => t.maxRetries),
    say: {
      missing: (schedule) =>
        `"${schedule}" (src/crons) is not in worker.triggers, so it never runs. Add triggers.scheduled({ schedule: "${schedule}" })`,
      extra: (schedule) =>
        `triggers.scheduled({ schedule: "${schedule}" }) has no cron in src/crons. Remove it, or add the cron`,
      noConsumer: `src/jobs has jobs but worker.triggers has no queue, so they never run. Add triggers.queue({ name: "<name>", maxRetries: ${MAX_RETRIES} })`,
      fewRetries: `no triggers.queue in worker.triggers has maxRetries: ${MAX_RETRIES} or more, so a failing job in src/jobs may be dropped without a log. Write it on the queue that runs the jobs`,
    },
  };
};

/**
 * dir の下の index.ts / index.tsx が export する GET / POST / ... を 1 本ずつ並べる。
 * kind は import の名前の頭（route0、page0）
 */
const handlersIn = (dir, kind, problems) => {
  const files = filesIn(dir)
    .filter((f) => ENTRY_NAMES.includes(path.basename(f)))
    .sort();
  // index.ts と index.tsx が同じディレクトリにあると、どちらが handler か決まらない
  const dirs = new Set();
  for (const file of files) {
    const at = path.dirname(file);
    if (dirs.has(at)) problems.push(`${at}: both index.ts and index.tsx. Keep one`);
    dirs.add(at);
  }
  const endpoints = files.flatMap((file, i) => {
    const relative = path.relative(dir, path.dirname(file)).split(path.sep).join("/");
    const routePath = routePathOf(relative, file, problems);
    const names = valueExportsOf(file, problems);

    for (const name of names) {
      const meant = METHODS.find((m) => m === name.toUpperCase());
      if (meant && meant !== name) problems.push(`${file}: export ${name} is not a method. Did you mean ${meant}?`);
    }
    const found = METHODS.filter((m) => names.includes(m));
    if (found.length === 0) problems.push(`${file}: no ${METHODS.join(" / ")} export, so it is no ${kind === "page" ? "page" : "endpoint"}`);

    return found.map((method) => ({ path: routePath, method, module: `${kind}${i}`, file, kind }));
  });
  return { files, endpoints };
};

/** レイアウトのファイル。そのディレクトリから下のページを包む */
const LAYOUT_NAMES = ["layout.ts", "layout.tsx"];

/**
 * src/pages の layout.tsx を、浅い順に。app.use(パス, jsxRenderer(Layout)) で登録するので、
 * 外側のレイアウトが先に登録され、内側のレイアウトは Layout を props で受け取って包まれる（Hono の入れ子のレイアウト）
 */
const layoutsIn = (pagesDir, problems) => {
  const files = filesIn(pagesDir).filter((f) => LAYOUT_NAMES.includes(path.basename(f)));
  const layouts = files.flatMap((file) => {
    const relative = path.relative(pagesDir, path.dirname(file)).split(path.sep).join("/");
    if (!valueExportsOf(file, problems).includes("Layout")) {
      problems.push(`${file}: no Layout export. Export the layout component: export const Layout = ({ children }) => ...`);
      return [];
    }
    const at = routePathOf(relative, file, problems);
    return [{ file, depth: relative === "" ? 0 : relative.split("/").length, pattern: at === "/" ? "*" : `${at}/*` }];
  });
  const dirs = new Set();
  for (const { file } of layouts) {
    if (dirs.has(path.dirname(file))) problems.push(`${path.dirname(file)}: both layout.ts and layout.tsx. Keep one`);
    dirs.add(path.dirname(file));
  }
  return layouts
    .sort((a, b) => a.depth - b.depth || (a.pattern < b.pattern ? -1 : 1))
    .map((layout, i) => ({ ...layout, module: `layout${i}` }));
};

/** どのページにも当たらない URL のページ。src/pages の直下だけ */
const NOT_FOUND_NAMES = ["_not-found.ts", "_not-found.tsx"];

/**
 * src/pages/_not-found.tsx。ページと同じく、ファイルの中で c.render まで書いた handler を export する。
 * どのメソッドにも返すので、名前はメソッドではなく handler。無ければ null
 */
const notFoundIn = (pagesDir, problems) => {
  const files = NOT_FOUND_NAMES.map((name) => path.join(pagesDir, name)).filter((f) => fs.existsSync(f));
  if (files.length === 0) return null;
  if (files.length > 1) problems.push(`${pagesDir}: both _not-found.ts and _not-found.tsx. Keep one`);
  const file = files[0];
  if (!valueExportsOf(file, problems).includes("handler"))
    problems.push(
      `${file}: no handler export. Export the page shown for a URL no page has: export const handler = (c: Context<RegisteredEnv>) => c.render(<NotFound />)`,
    );
  return { file };
};

/**
 * src/routes の一番上の段（/api など）。その下で、どの endpoint にも当たらない URL は JSON の 404 にする。
 * :param や / に置いた endpoint は、ページの URL と見分けられないので数えない
 */
const apiPrefixesOf = (routes) =>
  [...new Set(routes.map((e) => e.path.split("/")[1]).filter((s) => s && !s.startsWith(":")))]
    .sort()
    .map((s) => `/${s}`);

/**
 * src/pages.gen.ts: ページ（GET のあるもの）の URL と、その :param から URL を作る href。
 * アイランド（ブラウザ）からも import するので、型と小さな関数だけにし、サーバーのものは import しない
 */
const pagesCode = (pages) => {
  const linked = [...new Map(pages.filter((e) => e.method === "GET").map((e) => [e.path, e])).values()];
  const paramsOf = (p) =>
    p
      .split("/")
      .filter((s) => s.startsWith(":"))
      .map((s) => s.slice(1).replace(/\{.*\}$/, ""));
  const entries = linked.map(({ path: p }) => {
    const params = paramsOf(p);
    return `  "${p}": {${params.length > 0 ? ` ${params.map((name) => `${name}: string`).join("; ")} ` : ""}};`;
  });
  return [
    "// Generated by `hnk prepare` from src/pages. Do not edit; run `pnpm hnk prepare`",
    "",
    "/** Every page (with GET) and the params its path takes */",
    `export type Pages = {${entries.length > 0 ? `\n${entries.join("\n")}\n` : ""}};`,
    "",
    "/**",
    " * A page's URL, its params filled in (encoded): `href(\"/groups/:slug\", { slug })`.",
    " * Write the query or the hash after it yourself",
    " */",
    "export const href = <P extends keyof Pages>(",
    "  path: P,",
    "  ...[params]: {} extends Pages[P] ? [] : [Pages[P]]",
    "): string =>",
    "  path.replace(/:(\\w+)(\\{[^}]*\\})?/g, (_, name: string, pattern?: string) => {",
    "    const value = (params as Record<string, string> | undefined)?.[name] ?? \"\";",
    "    // [...path] takes the rest of the path: each segment is encoded, the slashes stay",
    "    return pattern ? value.split(\"/\").map(encodeURIComponent).join(\"/\") : encodeURIComponent(value);",
    "  });",
    "",
  ].join("\n");
};

/** 生成するコード、または止める理由。cloudflare は readCloudflareConfig で読んだもの（cloudflare.config.ts が無ければ null） */
export const generate = (src, cloudflare = null) => {
  const routesDir = path.join(src, "routes");
  const problems = [];
  const main = path.join(src, MAIN);
  if (!fs.existsSync(main))
    problems.push(`${main} is missing. It builds the app and exports makeDeps (the deps handlers read in c.var.deps)`);
  else if (!valueExportsOf(main, problems).includes("makeDeps"))
    problems.push(`${main}: no makeDeps export. Export the function that builds deps: export const makeDeps = (env: Env) => ({ ... })`);
  const importPath = (file) => `./${path.relative(src, file).replace(/\.tsx?$/, "")}`;

  // endpoint（src/routes）とページ（src/pages）。同じ規則でディレクトリが URL、export の名前がメソッド
  const routes = handlersIn(routesDir, "route", problems);
  const pagesDir = path.join(src, "pages");
  const hasPages = fs.existsSync(pagesDir);
  const pages = hasPages ? handlersIn(pagesDir, "page", problems) : { files: [], endpoints: [] };
  const endpoints = [...routes.endpoints, ...pages.endpoints];
  // 1 つの URL は 1 つの index.ts。group を外した結果ぶつかったら、[id] と [itemId] のように param 名だけ
  // 違う場合も同じ URL なので、形で比べて止める。ページとルートの間も同じ
  const owners = new Map();
  const clashes = new Set();
  for (const e of endpoints) {
    const shape = shapeOf(e.path);
    const owner = owners.get(shape);
    if (!owner) owners.set(shape, { file: e.file, path: e.path });
    // 同じディレクトリの index.ts と index.tsx は handlersIn で止めている
    else if (owner.file !== e.file && path.dirname(owner.file) !== path.dirname(e.file)) {
      const also = owner.path === e.path ? owner.file : `${owner.path} in ${owner.file}`;
      clashes.add(`${e.file}: ${e.path} is also ${also}. One URL, one index file`);
    }
  }
  problems.push(...clashes);
  endpoints.sort(byPath);

  const layouts = hasPages ? layoutsIn(pagesDir, problems) : [];
  const notFound = hasPages ? notFoundIn(pagesDir, problems) : null;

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
  if (cloudflare && !cloudflare.warning) problems.push(...triggerProblems(cloudflare, crons, jobs));

  if (problems.length > 0) return { problems };

  const apis = endpoints.filter((e) => e.kind === "route");
  const schemas = apis.map(
    (e) => `EndpointSchema<"${e.method.toLowerCase()}", "${e.path}", typeof ${e.module}.${e.method}>`,
  );
  const prefixes = apiPrefixesOf(routes.endpoints);
  const used = endpoints.length > 0 || layouts.length > 0 || notFound !== null;
  const lines = [
    "// Generated by `hnk prepare` from src/routes and src/pages. Do not edit; run `pnpm hnk prepare`",
    'import type { Hono } from "hono";',
    ...(layouts.length > 0 ? ['import { jsxRenderer } from "hono/jsx-renderer";'] : []),
    'import type { makeDeps } from "./main";',
    `import { ${notFound ? "NotFound, " : ""}registerEndpoint${notFound ? ", setCurrentUserForNotFound" : ""}${schemas.length > 0 ? ", type EndpointSchema" : ""} } from "hono-kit";`,
    ...routes.files.map((file, i) => `import * as route${i} from "${importPath(file)}";`),
    ...pages.files.map((file, i) => `import * as page${i} from "${importPath(file)}";`),
    ...layouts.map((l) => `import * as ${l.module} from "${importPath(l.file)}";`),
    ...(notFound ? [`import * as notFound from "${importPath(notFound.file)}";`] : []),
    ...cronFiles.map((file, i) => `import * as cron${i} from "${importPath(file)}";`),
    ...jobFiles.map((file, i) => `import * as job${i} from "${importPath(file)}";`),
    "",
    ...(notFound
      ? [
          "/** The top segments of src/routes. A URL under them that no endpoint has is answered as JSON, the rest with the 404 page */",
          `const apiPrefixes: string[] = [${prefixes.map((p) => `"${p}"`).join(", ")}];`,
          "",
        ]
      : []),
    "/**",
    " * Every endpoint and page, static paths first, after the layouts of src/pages (outer ones first).",
    " * buildApp calls this once, after its middleware",
    " */",
    `export const registerRoutes = (${used ? "app" : "_app"}: Parameters<typeof registerEndpoint>[0]) => {`,
    ...layouts.map((l) => `  app.use("${l.pattern}", jsxRenderer(${l.module}.Layout));`),
    ...(notFound
      ? [
          "  app.notFound(async (c) => {",
          "    if (apiPrefixes.some((p) => c.req.path === p || c.req.path.startsWith(`${p}/`)))",
          "      return c.json({ error: { code: NotFound.code, message: NotFound.message } }, 404);",
          "    // No page's guard ran: set currentUser as optionalAuth does, for the layout",
          "    await setCurrentUserForNotFound(c);",
          "    c.status(404);",
          "    return notFound.handler(c);",
          "  });",
        ]
      : []),
    ...endpoints.map((e) => `  registerEndpoint(app, "${e.method}", "${e.path}", ${e.module}.${e.method});`),
    "};",
    "",
    "/** Every endpoint's input and responses (src/routes; pages are not in it). hc<AppType>(url) gives a typed client */",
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

  return { code: lines.join("\n"), ...(hasPages && { pages: pagesCode(pages.endpoints) }) };
};

/** 中身が変わったときだけ書く。保存のたびに生成物を触らないように */
const writeIfChanged = (out, code) => {
  if (!fs.existsSync(out) || fs.readFileSync(out, "utf8") !== code) {
    fs.writeFileSync(out, code);
    console.log(`✓ ${out} written`);
  }
};

/** routes.gen.ts と、src/pages があれば pages.gen.ts を書く。hono-kit/vite も使う */
export const writeRoutes = async (src) => {
  const out = path.join(src, "routes.gen.ts");
  // src の中は待ったあとに読むので、待つ間に変わっても古い内容は書かない
  const config = path.resolve(src, "..", CLOUDFLARE_CONFIG);
  const cloudflare = fs.existsSync(config) ? await readCloudflareConfig(config) : null;
  if (cloudflare?.warning) console.warn(`⚠ ${cloudflare.warning}`);
  const result = generate(src, cloudflare);
  if ("problems" in result) {
    console.error(`✗ ${out} not written:\n${result.problems.map((p) => `  ${p}`).join("\n")}`);
    return false;
  }
  writeIfChanged(out, result.code);
  if (result.pages !== undefined) writeIfChanged(path.join(src, "pages.gen.ts"), result.pages);
  return true;
};

export const prepare = async ({ watch }) => {
  const src = "src";
  if (!fs.existsSync(path.join(src, "routes"))) {
    console.error("✗ Run this at the app root (where src/routes is)");
    process.exit(1);
  }
  if (!watch) {
    if (!(await writeRoutes(src))) process.exit(1);
    return;
  }
  await writeRoutes(src);
  let timer;
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(() => writeRoutes(src), 50);
  };
  // pages・crons・jobs は無い間は見張れないので、src ごと見て、この 4 つの変更だけ拾う（pages.gen.ts は含めない）
  const watched = ["routes", "pages", "crons", "jobs"].map((dir) => path.join(src, dir));
  fs.watch(src, { recursive: true }, (_, file) => {
    const changed = file && path.join(src, file);
    if (changed && watched.some((dir) => changed === dir || changed.startsWith(`${dir}${path.sep}`))) again();
  });
  for (const config of [WRANGLER, CLOUDFLARE_CONFIG]) if (fs.existsSync(config)) fs.watch(config, again);
  console.log(`watching ${watched.join(", ")}`);
};
