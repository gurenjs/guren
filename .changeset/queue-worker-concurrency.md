---
"@guren/server": minor
"@guren/cli": minor
---

Queue workers take a `concurrency` option (`guren queue:work --concurrency=<n>`) to run up to that many jobs at once, which speeds up jobs that wait on I/O. The default stays 1, one job at a time in queue order; above 1, jobs may finish out of order.
