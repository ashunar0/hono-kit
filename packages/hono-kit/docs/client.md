# Calling the API from the browser

`createClient` from `hono-kit/client` is Hono's `hc` answering `{ data, error }` instead of a `Response`. Make it once, with the same arguments as `hc` (`headers`, `init`, `fetch`, ...):

```ts
import { createClient } from "hono-kit/client";
import type { AppType } from "#/routes.gen";

export const api = createClient<AppType>("/");
```

```ts
const { data, error } = await api.events[":id"].join.$post({ param: { id } });
if (error) {
  if (error.code === "EVENT_FULL") return show(`${error.details.left} seats left`); // status is 409 here
  return show("Something went wrong");
}
data.ticket; // typed once error is ruled out
```

Import `AppType` with `import type`, so no server code reaches the browser. What sends no request (`$url`, `$path`, `$ws`) is `hc`'s own.

A request never throws. Besides the failures its endpoint declares, `error.code` may be:

| `code`                | When                                                                                                          | `status`     |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ------------ |
| `INTERNAL`            | The server failed unexpectedly                                                                                | as received  |
| `UNEXPECTED_RESPONSE` | The answer is not the API's: the HTML of a 502, or a success that is not JSON                                 | as received  |
| `NETWORK_ERROR`       | No answer: offline, a timeout (`AbortSignal.timeout`), a connection lost halfway. `cause` is what was thrown | `undefined`  |
| `ABORTED`             | You stopped it with an `AbortSignal` (`$get(args, { init: { signal } })`). Usually there is nothing to show   | `undefined`  |

Do not use these codes for the app's own failures. End with a default for the other codes: a server newer than the page may answer a code the page does not know.

For a file, a stream, a redirect or a response header, call `hc` from `hono/client` and read the `Response` yourself. Through `createClient`, a success that is not JSON is `UNEXPECTED_RESPONSE`, and its `data` has the type `never`.
