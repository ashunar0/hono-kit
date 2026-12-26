// expect: hnk(no-module-scope-state) | sent at module scope is changed in a function (sent.push() on line 21, sent.length = ... on line 22)
// expect: hnk(no-module-scope-state) | queue at module scope is changed in a function (queue.shift() on line 25)
// expect: hnk(no-module-scope-state) | cache at module scope is changed in a function (cache[key] = ... on line 28, delete cache[key] on line 29)
// expect: hnk(no-module-scope-state) | stats at module scope is changed in a function (stats.count++ on line 32, stats.total += ... on line 33)
// expect: hnk(no-module-scope-state) | settings at module scope is changed in a function (Object.assign(settings, ...) on line 36)
// expect: hnk(no-module-scope-state) | state at module scope is changed in a function (state.items.push() on line 39, state.last.id = ... on line 40)
// expect: hnk(no-module-scope-state) | groups at module scope is changed in a function (groups[key].push() on line 43)
// expect: hnk(no-module-scope-state) | wrapped at module scope is changed in a function ((wrapped as { a: number }).a = ... on line 46)
// expect: hnk(no-module-scope-state) | seen at module scope is changed in a function (seen.push() on line 49)
export const sent: string[] = [];
const queue = ["a"], untouched = ["b"];
const cache: Record<string, string> = {};
const stats = { count: 0, total: 0 };
const settings = { theme: "light" } satisfies { theme: string };
const state = { items: [] as string[], last: { id: "" } };
const groups: Record<"a" | "b", string[]> = { a: [], b: [] };
const wrapped = { a: 1 } as const;
const seen: string[] = [];

export const send = (mail: string) => {
  sent.push(mail);
  if (sent.length > 100) sent.length = 0;
};
export function next() {
  return queue.shift() ?? untouched[0];
}
export const remember = (key: string, value: string) => {
  cache[key] = value;
  if (value === "") delete cache[key];
};
export const count = (n: number) => {
  stats.count++;
  stats.total += n;
};
export const configure = (theme: string) => {
  Object.assign(settings, { theme });
};
export const add = (id: string) => {
  state.items.push(id);
  state.last.id = id;
};
export const group = (key: "a" | "b", id: string) => {
  groups[key].push(id);
};
export const widen = () => {
  (wrapped as { a: number }).a = 2;
};
export const visit = (ids: string[]) => {
  ids.forEach((id) => { seen.push(id); });
};
