// expect: domains(imports) | rules know nothing of HTTP or deps: keep them plain functions and values (a failure is a plain { code, message } object). ok() and err() come from "hono-kit/result"
// expect: domains(imports) | src/domains/member/rules.ts may not import hono-kit/page
// expect: domains(imports) | src/domains/member/rules.ts may not import hono/http-exception
import { ok } from "hono-kit";
import { toPage } from "hono-kit/page";
import { HTTPException } from "hono/http-exception";

export const used = [ok, toPage, HTTPException];
