---
'@guren/cli': minor
---

Under `screens: 'first'`, the screens task's `pages` step runs the application's `build:prototype` script after `guren check`, and is blocked where the script is missing. Its record fingerprints the prototype fixture, so an edit to the fixture expires it. The test skeleton `plan:scaffold` writes for such a plan takes its `TestApp` with the prototype fixtures off, so a route still on its fixture answers 501 once its middleware and contract pass rather than rendering fixture data.
