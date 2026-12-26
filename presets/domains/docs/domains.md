# Domains

<!-- Copied from hono-kit's presets/domains (https://github.com/ashunar0/hono-kit/tree/main/presets/domains). Change it there first, then copy again. -->

The business rules live in `src/domains/<noun>/`, outside the routes. Every domain draws from the same list of file kinds below, and **what a file imports decides which kind it is**, so where a function goes is never a judgment of size. Between domains the rules are those of a modular monolith: one app and one database, split into domains that touch each other only through what each one publishes. `lint/domains.mjs` (rule `domains/imports`) stops an import that breaks the tables below, and `domains/queries-read-only` stops a write in `src/queries/`.

```
src/domains/<noun>/
  index.ts            # what other domains and the routes may call: queries, usecases
  rules.ts            # no I/O: values, plain functions, failures, the shapes of values (monthSchema). Read directly, by anyone
  queries.ts          # reads (SELECT) of this domain's tables
  mutations.ts        # writes (INSERT / UPDATE / DELETE) of this domain's tables
  usecases/<verb>.ts  # one operation: read, check, write. Named by a verb (recordExpense)
  usecases/_<name>.ts # a part two usecases of this domain share (usecases/_withinBudget.ts)
```

A domain has only the kinds it has something to put in: no empty files (a domain of values alone has only `rules.ts`). The list is fixed: no other kind of file is added to a domain. Each kind has the same role and rules in every domain.

## Inside a domain: where a function goes

1. Needs no database, no deps, no HTTP → `rules.ts`
2. Only reads → `queries.ts`
3. Only writes → `mutations.ts`
4. Anything else (reads and writes, reads another domain, uses deps, decides from what it read) → `usecases/<verb>.ts`, in the domain that owns the table it writes

An entry point (a route, or the handler of a cron, a queue or a webhook) stays thin: it calls queries and usecases. What it may put together itself is only a read that makes its response: it calls each domain's queries and combines the results into one response (a list with a flag from another domain, a summary). A read whose result is used to write, send or decide (which alerts to send now) is a usecase, even when it begins by reading another domain. A cron or a queue returns no response, so in practice only routes put reads together.

What goes in `queries.ts` is decided by what the domain needs, not by what a response needs. Reading an order with its returns and refunds together belongs there when a usecase decides from it (how much can still be refunded); when only a response shows them together, it does not.

### Reads that make a response: `_read.ts`

When several endpoints of a resource return the same shape and making it takes more than one read (an order with its lines, returns and refunds; a cart with its books and an estimate), the reads go in that resource's `src/routes/<noun>/_read.ts`:

- It calls queries (and plain functions of rules, such as a price estimate) and returns the shape of `_response.ts`. It writes nothing
- It takes the db as an argument, so an endpoint that has just written reads what it wrote
- Only the routes of its own resource use it. Another resource reads only `_response.ts`, as before
- An endpoint that needs a single read to make its response does it in place, without a `_read.ts`

A page does the same: the reads that make its props go in a `_` file in `src/pages/`, in the nearest directory shared by the pages that use them (hono-kit's `docs/pages.md`). Neither goes in a domain.

### A search across domains: `src/queries/`

When the filter, the order or the totals of a list depend on tables of several domains (only the books that can be borrowed: `book` and `loan`), the read goes in `src/queries/<function>.ts` (`src/queries/searchBooks.ts`) and JOINs them in SQL:

- It only reads, to show. It never writes: a read across domains cannot leave a row that breaks a domain's rules, a write can
- Only an entry point calls it, never a domain. A usecase decides from its domains' queries and from the condition in its update
- It returns only what the response or the page needs
- A condition the rules also define (what "overdue" means) may be shared as a function in the owner's `queries.ts`; import only such a condition from there, not a read. The lint cannot tell the two apart
- When one domain's tables are enough for the condition, it is not used: a list that only shows another domain's value (a customer's name on an invoice) is put together in the entry point

## Between domains

1. **Outside a domain, two of its files are read: `index.ts` and `rules.ts`** (`#/domains/budget/index`, never `#/domains/budget/queries`). A domain's own files import each other directly, never their own `index.ts`
2. **`index.ts` publishes queries and usecases only**, one line each
3. **To change another domain's data, call that domain's usecase.** A usecase may call another domain's usecase through its `index.ts`
4. **A table belongs to one domain.** Only that domain's queries and mutations touch it, and `src/queries/` may read it. Another domain reads it through the owner's queries. `src/db/schema.ts` puts each domain's tables under a heading of their own (`// ── expense ──`), so the owner shows, and the lint stops a domain's queries or mutations importing a table under another heading. A value of another domain is copied into your own table only to keep it as it was at that time (an order line keeps the title and the price), or when it never changes and reading it from the owner would go through the owner's rows every time (a return window keeps when its order was shipped)
5. **Domains do not depend on each other in a circle.** Not expense → budget and budget → expense. A circle means something sits in the wrong domain. Fix it in this order:
   1. Look at whose state decides when it happens. If it is one domain's, move it there. If it spans both, put it in the later one: the one whose rows cannot be made without the other's, which holds the foreign key (`returns.order_id`: a return comes after its order). Closing an order's points depends on when it was shipped (order) and on returns not settled (return), so it goes to return
   2. If both need a word, move it into a domain of its own with rules only, below both. Expenses and budgets both need the list of categories, so it is the `category` domain. A word of this app's business (a category) is a domain; what any app has (yen, dates) goes in the shared place, `src/lib/`
   3. If neither works, the two were one domain: put them together

   Once fixed, the later one reads the earlier one (a return reads its order), never the other way

`rules.ts` imports nothing but zod and `hono-kit/result`, so anyone may read it. `index.ts` publishes queries, so a file below them (`rules.ts`, `src/db/**`) that read an `index.ts` would import its way round (`src/db/schema.ts` → `coupon/index` → `coupon/queries` → `src/db/schema.ts`).

A case this page does not settle is a hole in the rules: stop and ask.

## What each file may import

| File                         | May import                                                                                                                                          | May not                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                   | its own domain's queries, usecases                                                                                                                  | rules, mutations, `usecases/_*`, anything outside its domain                                                                                   |
| `rules.ts`                   | another domain's `rules.ts`, `src/lib`, a schema library (zod), `hono-kit/result` (`ok`, `err`), types                                              | drizzle, `#/db`, hono, the rest of hono-kit (values), any `index.ts`, queries / mutations / usecases, `src/queries`                            |
| `queries.ts`, `mutations.ts` | `#/db`, drizzle, hono-kit, its own domain's files, another domain's `rules.ts`, `src/lib`                                                           | another domain's `index.ts` and other files, its own usecases, `src/queries`                                                                   |
| `usecases/*`                 | its own domain's queries / mutations / rules / `usecases/_*`, another domain's `index.ts` and `rules.ts`, `src/lib`, hono-kit                       | drizzle (values), `src/queries`, another usecase of its own domain (share through `usecases/_*`)                                               |
| `src/queries/*`              | `#/db` with every table, drizzle, a domain's `rules.ts`, the SQL conditions in a domain's `queries.ts`, `src/lib`                                   | a domain's `index.ts`, mutations and usecases, `src/components`, `src/pages`, `src/routes/**`                                                  |
| `src/routes/**`              | `src/queries`, a domain's `index.ts` and `rules.ts`, its own resource's `_*` files, another resource's `_response.ts`, types from `#/db`, `src/lib` | a domain's other files, drizzle (but `drizzle()` of its driver, to make the db it passes to a domain), `#/db` values, another resource's files |
| `src/pages/**`               | `src/queries`, a domain's `index.ts` and `rules.ts`, other files in `src/pages`, `src/components`, types from `#/db`, `src/lib`                     | a domain's other files, drizzle (but `drizzle()` of its driver, as in a route), `#/db` values, `src/routes/**`                                 |
| `src/db/**`                  | a domain's `rules.ts`, so a table can use a list of values (`categories`), `src/lib`                                                                | any `index.ts`, a domain's other files, `src/queries`                                                                                          |
| `src/lib/**`                 | other files in `src/lib`, packages                                                                                                                  | any domain, `src/db`, `src/queries`, `src/routes/**`                                                                                           |
| `src/components/**`          | types from `src/queries`; the rest as "anything else"                                                                                               | values from `src/queries`; the rest as "anything else"                                                                                         |
| anything else                | `src/queries` (not `src/durable-objects`), a domain's `index.ts` and `rules.ts`, `src/lib`                                                          | `src/routes/**`, a domain's other files                                                                                                        |

A shape two resources return (a loan from `POST /books/[id]/borrow` and from `GET /loans`) goes in the `_response.ts` of the resource it is, and the other route imports it from there. It is the API's shape, not a rule: when what the API shows and what the domain holds part ways, only `_response.ts` changes.

## Writing

- **What must be written together lives in one domain.** When two rows must never be written one without the other, their tables belong to the same domain: the domain of the usecase that writes them. A carry-over of a budget is written when a month is closed, so it is the month's, and budget reads it through month's queries
- To write them together, the usecase puts the mutations in one `db.batch([...])` (D1; `db.transaction` on pg)
- Every write goes through a usecase, even one with nothing to check (`setBudget`): otherwise "is there a check?" is a choice made each time, and adding one later moves the code
- `mutations.ts` returns the query, not yet run. The usecase awaits it and reads the result: no row back from an update means it found nothing or lost to another edit

## Writing across domains

A usecase that changes several domains holds the steps and calls each domain's usecase in turn (cancelling an order: order → inventory → coupon). The routes and the cron call that one usecase. On D1 the steps cannot be one transaction: how to keep a failure halfway from breaking anything is in the design-knowledge skill (a write in steps, a thing whose state moves).

Events between domains are not used while the domains share one database: they are harder to follow than a call. Something that may happen later on its own (a mail) can go through a Queue when it comes up.

## An entry point that works through many (cron, queue)

- The entry point calls **a usecase that picks** and **a usecase for one**: the order cron picks with `ordersToSweep` and calls `cancelOrder` on each; the stock alert cron picks with `pickDueStockAlerts` and calls `sendStockAlert` on each
- The one that picks writes nothing: it decides what to work on and returns it. When one domain's queries are enough to pick, a query does it
- The entry point holds only the loop and "one failure does not stop the rest"
- The two are not put together into one usecase: a usecase does not call another usecase of its own domain
- The usecase for one does not trust what was decided when it was picked: it switches the state with a conditional update (design-knowledge: a thing whose state moves)
