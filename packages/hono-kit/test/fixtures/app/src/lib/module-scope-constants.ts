// 変えていない一覧、読み込み中に組み立てる表、同じ名前の別の変数は止めない
const roles = ["admin", "member"] as const;
const labels: Record<string, string> = { admin: "Admin" };
const list = [3, 1, 2];
const cache: Record<string, number> = {};
const nav = { router: { push: (path: string) => path }, sort: () => [] as string[] };

const codes: Record<string, number> = {};
for (const [i, role] of roles.entries()) codes[role] = i;
const names: string[] = [];
roles.forEach((role) => {
  names.push(role);
});
const squares: number[] = [];
(() => {
  for (const n of list) squares.push(n * n);
})();
labels.member = "Member";

export const labelOf = (role: string) => labels[role] ?? codes[role] ?? names[0] ?? squares[0];
export const sorted = () => [...list].sort((a, b) => a - b);
export const copied = () => list.toSorted((a, b) => a - b).reverse();
export const merged = () => Object.assign({}, cache, labels);
export const go = () => [nav.router.push("/"), nav.sort()];

export const byParam = (list: number[]) => {
  list.push(1);
};
export const byLocal = () => {
  const cache: Record<string, number> = {};
  cache.a = 1;
  return cache;
};
