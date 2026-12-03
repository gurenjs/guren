---
"@guren/orm": patch
---

Let `createMySqlDatabase()` sign in to a local MySQL 8.4 again with mysql2 3.26. That release stopped fetching the server's RSA public key over a connection without TLS unless `allowPublicKeyRetrieval` is set, which broke the first connect of a `caching_sha2_password` user (the MySQL 8.4 default) against a local container. The factory now sets the option when the connection string names a loopback host (`localhost`, `127.x.x.x`, `::1`) and the installed mysql2 knows it. A remote host is left alone, and an `allowPublicKeyRetrieval` in the URL or the client options always wins.
