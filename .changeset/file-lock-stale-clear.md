---
"@guren/cli": patch
---

The lock behind `board:apply`, `nav:add`/`nav:remove` and `guren dev-center` no longer lets two writers hold it at once. A waiter that read a dead holder used to move the lock aside and put it back, and in that gap it could move a lock a live process had taken since, after which a third waiter could take the empty path. A stale lock is now removed only by the waiter holding `<name>.clear`, and only while it is still the file judged stale. Both files are linked into place with the process id already written, and a waiter that cannot read an old lock now gives up at its deadline instead of retrying without pause.
