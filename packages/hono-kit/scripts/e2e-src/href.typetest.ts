/**
 * src/pages.gen.ts の href: ページの URL と、その :param だけを受け取る
 */
import { href } from "./pages.gen";

href("/") satisfies string;
href("/admin");
href("/members/:id", { id: "a b" });

// @ts-expect-error :id のあるページは params が要る
href("/members/:id");

// @ts-expect-error params の名前が違う
href("/members/:id", { slug: "x" });

// @ts-expect-error params の無いページに params は渡せない
href("/", { id: "x" });

// @ts-expect-error ページの無い URL
href("/nowhere");

// @ts-expect-error API（src/routes）の URL はページではない
href("/tickets/:id", { id: "x" });
