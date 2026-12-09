---
'@guren/server': patch
---

The vendored Inertia client and the sources the dev asset pipeline serves in production now send `Cache-Control: public, max-age=3600` instead of a one-year lifetime. Their file names carry no content hash, so after a deploy that changed them browsers kept the old copy for up to a year.
