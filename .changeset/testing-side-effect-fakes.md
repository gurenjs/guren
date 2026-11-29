---
"@guren/testing": minor
---

`TestApp` gains `fakeEvents()`, `fakeQueue()`, `fakeMail()`, `fakeNotifications()` and `fakeBroadcasts()` (RFC 0044 §4). Each binds a recording manager in place of the app's for one test (`using events = app.fakeEvents()`) and returns the fake with its assertions, so a test no longer wraps a fake in a manager by hand. `fakeNotifications()` and `fakeBroadcasts()` are new fakes: notifications are recorded with the channels `via()` names and whether they were queued, `shouldSend()` honoured; broadcasts are recorded under the name and channels a client subscribes to.
