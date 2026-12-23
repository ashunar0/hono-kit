import { type CronContext, err, ok } from "hono-kit";
import { createWorker } from "hono-kit/worker";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { buildApp, makeDeps } from "#/main";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const controller = (cron: string) =>
  ({ cron, scheduledTime: Date.UTC(2026, 9, 1, 8), noRetry: () => {} }) as ScheduledController;

it("scheduled: a job gets deps and now, and the controller to tell crons apart", async () => {
  const ran: string[] = [];
  // A job that reads only deps and now takes CronContext, so a test calls it with { deps, now }
  const daily = async ({ now }: CronContext) => void ran.push(`daily ${now.toISOString()}`);
  const worker = createWorker({
    makeDeps,
    fetch: buildApp().fetch,
    scheduled: async ({ deps, now, controller, ctx }) => {
      expect(deps.db).toBeDefined();
      expect(ctx.waitUntil).toBeTypeOf("function");
      if (controller.cron === "0 8 * * *") return daily({ deps, now });
      ran.push(`other ${controller.cron}`);
    },
  });

  await worker.scheduled!(controller("0 8 * * *"), env, ctx);
  await worker.scheduled!(controller("0 0 1 * *"), env, ctx);

  expect(ran).toEqual(["daily 2026-10-01T08:00:00.000Z", "other 0 0 1 * *"]);
});

it("queue: a job gets the message and its batch too, and its Result acks or retries it", async () => {
  const done: string[] = [];
  const message = (id: string, body: number) => ({
    id,
    body,
    attempts: 2,
    timestamp: new Date(0),
    ack: () => done.push(`ack ${id}`),
    retry: () => done.push(`retry ${id}`),
  });
  const worker = createWorker<number>({
    makeDeps,
    fetch: buildApp().fetch,
    queue: async ({ body, message, batch }) => {
      expect(message.attempts).toBe(2);
      if (batch.queue !== "mails") return err("UNKNOWN_QUEUE");
      return body > 0 ? ok(undefined) : err("AGAIN");
    },
  });

  const batch = { queue: "mails", messages: [message("a", 1), message("b", 0)] } as unknown as MessageBatch<number>;
  await worker.queue!(batch, env, ctx);

  expect(done).toEqual(["ack a", "retry b"]);

  // Another queue is told apart by batch.queue
  await worker.queue!({ ...batch, queue: "exports" } as MessageBatch<number>, env, ctx);
  expect(done).toEqual(["ack a", "retry b", "retry a", "retry b"]);
});

it("queue: a throw retries only that message, and is logged as one JSON line with the queue and the message id", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const done: string[] = [];
  const message = (id: string) => ({
    id,
    body: 0,
    attempts: 1,
    timestamp: new Date(0),
    ack: () => done.push(`ack ${id}`),
    retry: () => done.push(`retry ${id}`),
  });
  const worker = createWorker<number>({
    makeDeps,
    fetch: buildApp().fetch,
    queue: async ({ message }) => {
      if (message.id === "a") throw new Error("boom");
      return ok(undefined);
    },
  });

  const batch = { queue: "mails", messages: [message("a"), message("b")] } as unknown as MessageBatch<number>;
  await worker.queue!(batch, env, ctx);

  expect(done).toEqual(["retry a", "ack b"]);
  expect(log).toHaveBeenCalledTimes(1);
  const line = JSON.parse(String(log.mock.calls[0]?.[0]));
  expect(line).toMatchObject({ level: "error", kind: "unhandled", queue: "mails", message: "a" });
  expect(line.error).toContain("boom");
  log.mockRestore();
});

it("crons: runs every cron whose schedule is the controller's, with now the scheduled time", async () => {
  const { beats } = await import("#/crons/heartbeat");
  const { crons } = await import("#/routes.gen");
  beats.length = 0;
  const worker = createWorker({ makeDeps, fetch: buildApp().fetch, crons });

  await worker.scheduled!(controller("0 8 * * *"), env, ctx);

  expect(beats).toEqual(["2026-10-01T08:00:00.000Z"]);
  // A trigger with no cron (added by hand) fails, instead of running nothing quietly
  await expect(worker.scheduled!(controller("0 9 * * *"), env, ctx)).rejects.toThrow(
    'No cron in src/crons has the schedule "0 9 * * *"',
  );
});

it("makeDeps: waitUntil is the event's own in scheduled too", async () => {
  const kept: Promise<unknown>[] = [];
  const worker = createWorker({
    makeDeps: (bindings, { waitUntil }) => {
      waitUntil(Promise.resolve("sent"));
      return makeDeps(bindings);
    },
    fetch: buildApp().fetch,
    scheduled: async () => {},
  });

  await worker.scheduled!(controller("0 8 * * *"), env, { ...ctx, waitUntil: (work: Promise<unknown>) => void kept.push(work) } as ExecutionContext);

  expect(await Promise.all(kept)).toEqual(["sent"]);
});
