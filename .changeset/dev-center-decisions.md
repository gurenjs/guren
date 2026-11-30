---
'@guren/cli': minor
---

`GUREN_DECISIONS=1 guren dev-center` lets a person approve or close a plan, or waive an element, from the Dev Center (RFC 0040 §12). It opens a decisions listener on a loopback port of its own, and a check that would go through links a confirmation there: clicking it reads the plan again, refuses a plan that changed since, runs the dry run, and only then runs the command, appending every attempt to `.guren/dev-center/decisions.log`. The token exists only in that confirmation, which no page on the application's origin can frame or read. Without the flag, and in the Dev Center `bun run dev` mounts, the page keeps giving the command to run in a terminal.
