---
"@guren/cli": patch
---

`guren codegen` writes the shared `Props` types in `.guren/pages.gen.ts` in page order, so the same commit gives the same file on macOS and Linux. They used to follow the order the filesystem listed the pages in. When two pages declare a type of the same name, which one the file kept depended on that order too; it is now always the one from the page that sorts first. The first `codegen` after upgrading may reorder these types once.
