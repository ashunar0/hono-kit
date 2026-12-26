# hono-kit docs

The rules of an app built on hono-kit, for the installed version. hono-kit fixes only the HTTP entries (`src/routes/` for the API, `src/pages/` for pages) and how to write them; how the rest of `src/` is split is up to the app. When unsure, read an existing resource under `src/routes/` to the end and write the same way.

Always read:

- [layout.md](layout.md): the files hono-kit fixes, and how to import
- [rules.md](rules.md): the rules every file keeps (time, currentUser, failures, check order, IDs, unique constraints, replies, lists, module scope, tests)

Read before you…

- **add a resource or an endpoint** under `src/routes/`: [resources.md](resources.md)
- **add a page, a layout or the 404 page** under `src/pages/`, or link to a page: [pages.md](pages.md)
- **call the API from the browser**: [client.md](client.md)
- **add cron, queue, webhook, WebSocket, mailer or gateway, or replace them in tests**: [inbound-outbound.md](inbound-outbound.md)
