---
"@guren/cli": patch
---

`guren codegen` checks each page's props against the types that page declares. When two pages declared a type of the same name with different members (a `Row` in both `posts/Index` and `users/Index`, say), `.guren/pages.gen.ts` kept one declaration for both, so `this.inertia()` accepted the wrong props for one page and refused the right ones. The later page's types now go into a namespace of their own. The same applies where one page's local type shares its name with another page's import or with a global such as `Error`. The generated file is unchanged for an app with no such names; an app that has them may see type errors for props that never matched their page.
