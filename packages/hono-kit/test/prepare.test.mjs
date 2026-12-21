/**
 * hnk prepare のテスト。一時ディレクトリに src/routes を書き、生成物か止める理由を見る
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { generate } from "../bin/prepare.mjs";

const ENDPOINT = "export const GET = createEndpoint({}, async () => {});\n";

const MAIN = "export const makeDeps = (env) => ({});\n";

/** src/routes の下のファイルと、src/main.ts（null なら置かない） */
const appWith = (files, main = MAIN) => {
  const src = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hnk-prepare-")), "src");
  for (const [file, text] of Object.entries(files)) {
    const full = path.join(src, "routes", file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  if (main !== null) fs.writeFileSync(path.join(src, "main.ts"), main);
  return src;
};

const registered = (code) => [...code.matchAll(/registerEndpoint\(app, "(\w+)", "([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`);

test("[id] は :id、静的な段が先", () => {
  const { code } = generate(appWith({ "invoices/[id]/index.ts": ENDPOINT, "invoices/overdue/index.ts": ENDPOINT }));
  assert.deepEqual(registered(code), ["GET /invoices/overdue", "GET /invoices/:id"]);
});

test("(名前) は URL に出ない", () => {
  const { code } = generate(
    appWith({ "(auth)/sessions/index.ts": ENDPOINT, "(signed-in)/invoices/[id]/index.ts": ENDPOINT }),
  );
  assert.deepEqual(registered(code), ["GET /invoices/:id", "GET /sessions"]);
  assert.match(code, /from "\.\/routes\/\(auth\)\/sessions\/index"/);
});

test("group を外して同じ URL になったら止まる", () => {
  const { problems } = generate(appWith({ "(a)/users/index.ts": ENDPOINT, "(b)/users/index.ts": ENDPOINT }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /\(b\)\/users\/index\.ts: \/users is also .*\(a\)\/users\/index\.ts\. One URL, one index file/);
});

test("param 名だけ違う同じ URL も止まる", () => {
  const { problems } = generate(appWith({ "items/[id]/index.ts": ENDPOINT, "items/[itemId]/index.ts": ENDPOINT }));
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /items\/\[itemId\]\/index\.ts: \/items\/:itemId is also \/items\/:id in .*items\/\[id\]\/index\.ts\. One URL, one index file/,
  );
});

test("group をまたいで param 名だけ違う同じ URL も止まる", () => {
  const { problems } = generate(
    appWith({ "(a)/items/[id]/index.ts": ENDPOINT, "(b)/items/[itemId]/index.ts": ENDPOINT }),
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /\(b\)\/items\/\[itemId\]\/index\.ts: \/items\/:itemId is also \/items\/:id in/);
});

test("catch-all の名前だけ違う同じ URL も止まる", () => {
  const { problems } = generate(
    appWith({ "files/[...path]/index.ts": ENDPOINT, "files/[...rest]/index.ts": ENDPOINT }),
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /files\/\[\.\.\.rest\]\/index\.ts: \/files\/:rest\{\.\+\} is also \/files\/:path\{\.\+\} in/);
});

test("[id] と [id]/child、[id] と [...path] は形が違うので止まらない", () => {
  const a = generate(appWith({ "items/[id]/index.ts": ENDPOINT, "items/[id]/child/index.ts": ENDPOINT }));
  assert.equal(a.problems, undefined);

  const b = generate(appWith({ "files/[id]/index.ts": ENDPOINT, "files/[...path]/index.ts": ENDPOINT }));
  assert.equal(b.problems, undefined);
});

test("[...path] は :path{.+}、:param より後", () => {
  const { code } = generate(
    appWith({
      "files/[...path]/index.ts": ENDPOINT,
      "files/[id]/meta/index.ts": ENDPOINT,
      "files/latest/index.ts": ENDPOINT,
    }),
  );
  assert.deepEqual(registered(code), ["GET /files/latest", "GET /files/:id/meta", "GET /files/:path{.+}"]);
  assert.match(code, /EndpointSchema<"get", "\/files\/:path\{\.\+\}"/);
});

test("catch-all の下に段があったら止まる", () => {
  const { problems } = generate(appWith({ "files/[...path]/meta/index.ts": ENDPOINT }));
  assert.match(problems[0], /\[\.\.\.path\] \(catch-all\) takes the rest of the path, so it must be the last segment/);
});

test("読めない括弧は文字どおり登録せず止める", () => {
  const { problems } = generate(appWith({ "posts/[id/index.ts": ENDPOINT }));
  assert.match(problems[0], /\[id is not a path segment/);
});

test("index.tsx も endpoint。import に拡張子は付けない", () => {
  const { code } = generate(appWith({ "pages/[id]/index.tsx": ENDPOINT }));
  assert.deepEqual(registered(code), ["GET /pages/:id"]);
  assert.match(code, /import \* as route0 from "\.\/routes\/pages\/\[id\]\/index";/);
});

test("同じディレクトリに index.ts と index.tsx があったら止まる", () => {
  const { problems } = generate(appWith({ "pages/index.ts": ENDPOINT, "pages/index.tsx": ENDPOINT }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /both index\.ts and index\.tsx/);
});

test("main.ts の makeDeps を Register に書く", () => {
  const { code } = generate(appWith({ "notes/index.ts": ENDPOINT }));
  assert.match(code, /import type \{ makeDeps \} from "\.\/main";/);
  assert.match(code, /interface Register \{\n    makeDeps: typeof makeDeps;/);
});

test("main.ts が無ければ止まる", () => {
  const { problems } = generate(appWith({ "notes/index.ts": ENDPOINT }, null));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /main\.ts is missing/);
});

test("main.ts が makeDeps を export していなければ止まる", () => {
  const { problems } = generate(appWith({ "notes/index.ts": ENDPOINT }, "export const buildApp = () => {};\n"));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /main\.ts: no makeDeps export/);
});

/** src/crons の下のファイルと、アプリの直下の wrangler.jsonc（null なら置かない） */
const appWithCrons = (crons, wrangler = null) => {
  const src = appWith({ "notes/index.ts": ENDPOINT });
  for (const [file, text] of Object.entries(crons)) {
    const full = path.join(src, "crons", file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  if (wrangler !== null) fs.writeFileSync(path.join(src, "..", "wrangler.jsonc"), wrangler);
  return src;
};

const cronAt = (schedule) =>
  `export const cron = createCron({ schedule: "${schedule}" }, async ({ deps, now }) => {});\n`;

test("src/crons の cron を、ファイルの場所を名前にして並べる。_ とテストは読まない", () => {
  const { code } = generate(
    appWithCrons({
      "sweep-orders.ts": cronAt("*/15 * * * *"),
      "billing/monthly.ts": cronAt("0 0 1 * *"),
      "_shared.ts": "export const x = 1;\n",
      "sweep-orders.test.ts": "it();\n",
    }),
  );
  assert.match(code, /\{ name: "billing\/monthly", \.\.\.cron0\.cron \}/);
  assert.match(code, /\{ name: "sweep-orders", \.\.\.cron1\.cron \}/);
  assert.doesNotMatch(code, /_shared|\.test/);
});

test("src/crons が無ければ crons は空", () => {
  const { code } = generate(appWith({ "notes/index.ts": ENDPOINT }));
  assert.match(code, /export const crons = \[\];/);
});

test("cron の export が無い、schedule が文字列でないファイルは止める", () => {
  const { problems } = generate(
    appWithCrons({
      "a.ts": "export const job = 1;\n",
      "b.ts": "const s = '0 8 * * *';\nexport const cron = createCron({ schedule: s }, async () => {});\n",
    }),
  );
  assert.equal(problems.length, 2);
  assert.match(problems[0], /a\.ts: no cron export/);
  assert.match(problems[1], /b\.ts: write the cron as createCron\(\{ schedule: "<a string>" \}/);
});

test("wrangler.jsonc の triggers.crons と同じなら通す（コメントと末尾のカンマがあっても）", () => {
  const wrangler = `{
  // https://example.com/a//b
  "name": "app", /* "crons": ["x"] */
  "triggers": { "crons": ["*/15 * * * *",], },
}`;
  const result = generate(appWithCrons({ "sweep.ts": cronAt("*/15 * * * *") }, wrangler));
  assert.ok("code" in result, result.problems?.join("\n"));
});

test("wrangler.jsonc とずれていたら、両方向とも止める", () => {
  const { problems } = generate(
    appWithCrons({ "sweep.ts": cronAt("*/15 * * * *") }, '{ "triggers": { "crons": ["0 8 * * *"] } }'),
  );
  assert.equal(problems.length, 2);
  assert.match(problems[0], /"\*\/15 \* \* \* \*" \(src\/crons\) is not in triggers\.crons/);
  assert.match(problems[1], /"0 8 \* \* \*" in triggers\.crons has no cron in src\/crons/);
});

/** src/jobs の下のファイルと、アプリの直下の wrangler.jsonc（null なら置かない） */
const appWithJobs = (jobs, wrangler = null) => {
  const src = appWithCrons({}, wrangler);
  for (const [file, text] of Object.entries(jobs)) {
    const full = path.join(src, "jobs", file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  return src;
};

const jobNamed = (name) => `export const job = defineJob({ name: "${name}", schema, run: async () => {} });\n`;

test("src/jobs の job を並べる。_ とテストは読まない", () => {
  const { code } = generate(
    appWithJobs({
      "notify-signup.ts": jobNamed("notify-signup"),
      "billing/send.ts": jobNamed("send-invoice"),
      "_slack.ts": "export const post = 1;\n",
      "notify-signup.test.ts": "",
    }),
  );
  assert.match(code, /import \* as job0 from "\.\/jobs\/billing\/send";/);
  assert.match(code, /import \* as job1 from "\.\/jobs\/notify-signup";/);
  assert.match(code, /export const jobs = \[job0\.job, job1\.job\];/);
});

test("src/jobs が無ければ jobs は空", () => {
  assert.match(generate(appWithJobs({})).code, /export const jobs = \[\];/);
});

test("job の export が無い、name が文字列でない、name が重なるファイルは止める", () => {
  const { problems } = generate(
    appWithJobs({
      "a.ts": "export const other = 1;\n",
      "b.ts": "const n = 'x';\nexport const job = defineJob({ name: n });\n",
      "c.ts": jobNamed("same"),
      "d.ts": jobNamed("same"),
    }),
  );
  assert.equal(problems.length, 3);
  assert.match(problems[0], /a\.ts: no job export/);
  assert.match(problems[1], /b\.ts: write the job as defineJob\(\{ name: "<a string>"/);
  assert.match(problems[2], /d\.ts: the job name "same" is also in .*c\.ts/);
});

test("job があるのに、consumer が無いか max_retries が足りなければ止める", () => {
  const job = { "a.ts": jobNamed("a") };
  const withConsumers = (consumers) => generate(appWithJobs(job, JSON.stringify({ queues: { consumers } }))).problems;

  assert.match(generate(appWithJobs(job, "{}")).problems[0], /queues\.consumers is empty/);
  assert.match(withConsumers([{ queue: "jobs" }])[0], /has "max_retries": 3 or more/);
  assert.match(withConsumers([{ queue: "jobs", max_retries: 2 }])[0], /has "max_retries": 3 or more/);
  assert.equal(withConsumers([{ queue: "other" }, { queue: "jobs", max_retries: 3 }]), undefined);
});

test("job が無ければ、consumer の max_retries は見ない", () => {
  assert.ok(generate(appWithJobs({}, '{ "queues": { "consumers": [{ "queue": "other" }] } }')).code);
});

/** src/routes と src/pages の下のファイル */
const appWithPages = (routes, pages) => {
  const src = appWith(routes);
  for (const [file, text] of Object.entries(pages)) {
    const full = path.join(src, "pages", file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  return src;
};

const PAGE = "export const GET = createHandler({ auth: allowAnonymous }, (c) => c.render(''));\n";
const LAYOUT = "export const Layout = ({ children }) => children;\n";

test("src/pages のページを src/routes と同じ規則で登録し、静的な段を先にする。AppType には入れない", () => {
  const { code } = generate(
    appWithPages(
      { "api/events/index.ts": ENDPOINT },
      { "index.tsx": PAGE, "groups/[slug]/index.tsx": PAGE, "groups/new/index.tsx": PAGE, "account.tsx": "export const x = 1;\n" },
    ),
  );
  assert.deepEqual(registered(code), ["GET /", "GET /api/events", "GET /groups/new", "GET /groups/:slug"]);
  assert.match(code, /import \* as page0 from "\.\/pages\/groups\/\[slug\]\/index";/);
  assert.match(code, /EndpointSchema<"get", "\/api\/events"/);
  assert.doesNotMatch(code, /EndpointSchema<"get", "\/groups/);
});

test("ページに GET などの export が無ければ止まる", () => {
  const { problems } = generate(appWithPages({ "api/index.ts": ENDPOINT }, { "index.tsx": "export const registerPages = () => {};\n" }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /pages\/index\.tsx: no GET \/ POST \/ PUT \/ PATCH \/ DELETE export, so it is no page/);
});

test("ページとルートで URL がぶつかったら止まる", () => {
  const { problems } = generate(appWithPages({ "events/[id]/index.ts": ENDPOINT }, { "events/[eventId]/index.tsx": PAGE }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /pages\/events\/\[eventId\]\/index\.tsx: \/events\/:eventId is also \/events\/:id in .*routes\/events\/\[id\]\/index\.ts/);
});

test("layout.tsx を浅い順に、そのディレクトリから下へ jsxRenderer で登録する", () => {
  const { code } = generate(
    appWithPages(
      { "api/index.ts": ENDPOINT },
      { "manage/layout.tsx": LAYOUT, "layout.tsx": LAYOUT, "groups/[slug]/layout.tsx": LAYOUT, "index.tsx": PAGE },
    ),
  );
  const uses = [...code.matchAll(/app\.use\("([^"]*)", jsxRenderer\((layout\d)\.Layout\)\)/g)].map((m) => m[1]);
  assert.deepEqual(uses, ["*", "/manage/*", "/groups/:slug/*"]);
  assert.match(code, /import \* as layout0 from "\.\/pages\/layout";/);
  // レイアウトはページより先に登録する
  assert.ok(code.indexOf("jsxRenderer(layout") < code.indexOf("registerEndpoint(app"));
});

test("Layout を export しない layout.tsx は止める", () => {
  const { problems } = generate(appWithPages({ "api/index.ts": ENDPOINT }, { "layout.tsx": "export default () => null;\n" }));
  assert.match(problems[0], /layout\.tsx: no Layout export/);
});

test("_not-found.tsx があれば、src/routes の一番上の段の下は JSON、それ以外は 404 にしてから handler", () => {
  const { code } = generate(
    appWithPages(
      { "api/events/index.ts": ENDPOINT, "webhooks/index.ts": ENDPOINT },
      { "index.tsx": PAGE, "_not-found.tsx": "export const handler = (c) => c.render('');\n" },
    ),
  );
  assert.match(code, /const apiPrefixes: string\[\] = \["\/api", "\/webhooks"\];/);
  assert.match(code, /c\.status\(404\);\n    return notFound\.handler\(c\);/);
  assert.match(code, /import \{ NotFound, registerEndpoint, setCurrentUserForNotFound/);
  // ページの guard が動かないので、JSON の 404 のあと、handler の前で currentUser を設定する（レイアウトが読む）
  const json = code.indexOf("return c.json(");
  const set = code.indexOf("await setCurrentUserForNotFound(c);");
  assert.ok(json < set && set < code.indexOf("return notFound.handler(c);"));
});

test("handler を export しない _not-found.tsx は止める", () => {
  const { problems } = generate(appWithPages({ "api/index.ts": ENDPOINT }, { "_not-found.tsx": "export const NotFound = () => null;\n" }));
  assert.match(problems[0], /_not-found\.tsx: no handler export/);
});

test("_not-found.tsx が無ければ notFound は登録しない（createApp の JSON の 404 のまま）", () => {
  const { code } = generate(appWithPages({ "api/index.ts": ENDPOINT }, { "index.tsx": PAGE }));
  assert.doesNotMatch(code, /app\.notFound/);
});

test("pages.gen.ts: GET のあるページの URL と params の型、href。サーバーのものは import しない", () => {
  const { pages } = generate(
    appWithPages(
      { "api/index.ts": ENDPOINT },
      {
        "index.tsx": PAGE,
        "groups/[slug]/index.tsx": PAGE,
        "files/[...path]/index.tsx": PAGE,
        "forms/index.tsx": "export const POST = createHandler({ auth: allowAnonymous }, (c) => c.body(null));\n",
      },
    ),
  );
  assert.match(pages, /"\/": \{\};/);
  assert.match(pages, /"\/groups\/:slug": \{ slug: string \};/);
  assert.match(pages, /"\/files\/:path\{\.\+\}": \{ path: string \};/);
  assert.doesNotMatch(pages, /\/forms/);
  assert.doesNotMatch(pages, /^import/m);
});

test("src/pages が無ければ pages.gen.ts は作らない", () => {
  assert.equal(generate(appWith({ "api/index.ts": ENDPOINT })).pages, undefined);
});
