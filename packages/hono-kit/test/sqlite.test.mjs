/**
 * hono-kit/sqlite の uniqueViolationOf と sqlValue。
 * D1 と libSQL の文面からぶつかった列を取り出せるか、INSERT ... SELECT に入れた値が列に合わせて変換されるか
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { eq } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { sqlValue, uniqueViolationOf } from "../src/sqlite.ts";

test("libSQL の文面から列を取り出す", () => {
  const error = new Error(
    "SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: members.email",
  );
  assert.equal(uniqueViolationOf(error), "members.email");
});

test("D1 の文面から列を取り出す", () => {
  const error = new Error(
    "D1_ERROR: UNIQUE constraint failed: members.user_id: SQLITE_CONSTRAINT",
  );
  assert.equal(uniqueViolationOf(error), "members.user_id");
});

test("drizzle が包んだ error は cause をたどる", () => {
  const cause = new Error("UNIQUE constraint failed: members.email");
  const wrapped = new Error("Failed query: insert into members ...", { cause });
  assert.equal(uniqueViolationOf(wrapped), "members.email");
});

test("複数列の一意制約は列を全部返す", () => {
  const error = new Error(
    "UNIQUE constraint failed: loans.member_id, loans.book_id",
  );
  assert.equal(uniqueViolationOf(error), "loans.member_id, loans.book_id");
});

test("式のインデックスはインデックスの名前を返す", () => {
  const error = new Error(
    "UNIQUE constraint failed: index 'members_email_lower'",
  );
  assert.equal(uniqueViolationOf(error), "members_email_lower");
});

test("一意制約の違反でなければ null", () => {
  assert.equal(
    uniqueViolationOf(new Error("FOREIGN KEY constraint failed")),
    null,
  );
  assert.equal(uniqueViolationOf("not an error"), null);
});

const rooms = sqliteTable("rooms", { id: text("id").primaryKey() });
const members = sqliteTable("members", {
  id: text("id").primaryKey(),
  roomId: text("room_id").notNull(),
  isOwner: integer("is_owner", { mode: "boolean" }).notNull(),
  joinedAt: integer("joined_at", { mode: "timestamp_ms" }).notNull(),
  leftAt: integer("left_at", { mode: "timestamp_ms" }),
});

const joinedAt = new Date("2026-04-01T00:00:00Z");

/** 部屋があるときだけ、メンバーを追加する */
const join = (db, roomId) =>
  db
    .insert(members)
    .select(
      db
        .select({
          id: sqlValue(members.id, "m1"),
          roomId: rooms.id,
          isOwner: sqlValue(members.isOwner, true),
          joinedAt: sqlValue(members.joinedAt, joinedAt),
          leftAt: sqlValue(members.leftAt, null),
        })
        .from(rooms)
        .where(eq(rooms.id, roomId)),
    )
    .returning();

const openDb = () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE rooms (id TEXT PRIMARY KEY);
    CREATE TABLE members (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, is_owner INTEGER NOT NULL, joined_at INTEGER NOT NULL, left_at INTEGER);
    INSERT INTO rooms VALUES ('r1');
  `);
  const db = drizzle(async (query, params) => ({
    rows: sqlite
      .prepare(query)
      .all(...params)
      .map((row) => Object.values(row)),
  }));
  return { sqlite, db };
};

test("sqlValue の値は、列に合わせて変換されて入る", async () => {
  const { sqlite, db } = openDb();
  assert.deepEqual(await join(db, "r1"), [
    { id: "m1", roomId: "r1", isOwner: true, joinedAt, leftAt: null },
  ]);
  assert.deepEqual(
    { ...sqlite.prepare("SELECT * FROM members").get() },
    {
      id: "m1",
      room_id: "r1",
      is_owner: 1,
      joined_at: joinedAt.getTime(),
      left_at: null,
    },
  );
});

test("条件に合う行がなければ、追加しない", async () => {
  const { sqlite, db } = openDb();
  assert.deepEqual(await join(db, "r2"), []);
  assert.equal(
    sqlite.prepare("SELECT count(*) AS n FROM members").get().n,
    0,
  );
});
