---
'create-guren-app': patch
'@guren/cli': patch
---

The scaffolded `ci.yml` and the `change.yml` that `guren add review` writes set `APP_KEY` to a key made for the run before the gate. The tests boot the app, which reads `APP_KEY`, and a scaffolded repository commits no `.env`, so every test failed on a fresh repository. An app scaffolded earlier can add the same step:

```yaml
      - name: Test key
        run: echo "APP_KEY=base64:$(openssl rand -base64 32)" >> "$GITHUB_ENV"
```
