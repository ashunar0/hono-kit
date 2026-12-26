# Calling the API from the browser

`createClient` from `hono-kit/client` is Hono's `hc` answering `{ data, error }` instead of a `Response`. Make it once, in a file of its own such as `src/api.ts`, with the same arguments as `hc` (`headers`, `init`, `fetch`, ...):

```ts
// src/api.ts
import { createClient } from "hono-kit/client";
import type { AppType } from "#/routes.gen";

export const api = createClient<AppType>("/");
// or, when every endpoint is under /api (src/routes/api/), so that it is api.events, not api.api.events
export const { api } = createClient<AppType>("/");
```

```ts
const { data, error } = await api.events[":id"].join.$post({ param: { id } });
if (error) {
  if (error.code === "EVENT_FULL") return show(`${error.details.left} seats left`); // status is 409 here
  return show("Something went wrong");
}
data.ticket; // typed once error is ruled out
```

Import `AppType` with `import type`, so no server code reaches the browser. What sends no request (`$url`, `$path`, `$ws`) answers what `hc` answers.

Pass the values of `param` as they are: they are encoded, in `$url`, `$path` and `$ws` too, and the handler reads the same string back. The URL is the one `href` makes. In a `[...path]` param the slashes stay and each segment is encoded.

A request never throws. Besides the failures its endpoint declares, `error.code` may be:

| `code`                | When                                                                                                          | `status`     |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ------------ |
| `INTERNAL`            | The server failed unexpectedly                                                                                | as received  |
| `UNEXPECTED_RESPONSE` | The answer is not the API's: the HTML of a 502, or a success that is not JSON                                 | as received  |
| `NETWORK_ERROR`       | No answer: offline, a timeout (`AbortSignal.timeout`), a connection lost halfway. `cause` is what was thrown | `undefined`  |
| `ABORTED`             | You stopped it with an `AbortSignal` (`$get(args, { init: { signal } })`). Usually there is nothing to show   | `undefined`  |
| `INVALID_PARAM`       | Not sent: a value of `param` is empty, `.` or `..` (a whole segment of a `[...path]` too), which would be the URL of another API, or is not valid Unicode. `$url`, `$path` and `$ws` throw a `TypeError` instead | `undefined`  |

Do not use these codes for the app's own failures. End with a default for the other codes: a server newer than the page may answer a code the page does not know.

## Showing an error

Do not show `error.message` as it is: the standard failures (`NotFound`, `Unauthorized`, ...) and the codes above have English messages for developers. Turn an error into the words of the app in one function, which takes the errors of every API as `ReplyError`:

```ts
import type { ReplyError } from "hono-kit/client";

/** fallback says what failed: "Could not save the event. Please try again" */
export const failureOf = ({ code, message, status, details }: ReplyError, fallback: string) => {
  if (code === "VALIDATION_ERROR") {
    return { message: "Check the fields", fields: (details ?? {}) as Record<string, string[]> };
  }
  // the app's own failures: their messages are written for the user
  if (status === 409 || status === 422) return { message, fields: {} };
  return { message: fallback, fields: {} };
};
```

Going to the sign-in page on a 401 is another function (`if (error?.status === 401) return goToSignIn();`): a form with input in it may rather show the error than lose the input.

A component that takes the call as a prop writes the type of its data: `onSave: (body: string) => Promise<DataReply<Post>>` (`DataReply` from `hono-kit/client`).

## Vite

When only code loaded after the page (an island) imports `hono-kit/client`, `vite dev` finds it late, and may reload the page the first time. Name it to have it ready from the start. A client imported by the page's entry needs nothing:

```ts
// vite.config.ts
optimizeDeps: { include: ["hono-kit/client"] },
```

## Files, streams and headers

For a file, a stream, a redirect or a response header, call `hc` from `hono/client` and read the `Response` yourself. `hc` does not encode `param`: write `param: { id: encodeURIComponent(id) }`. Through `createClient`, a success that is not JSON is `UNEXPECTED_RESPONSE`, and its `data` has the type `never`.
