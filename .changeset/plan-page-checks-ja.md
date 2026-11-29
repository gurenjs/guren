---
"@guren/cli": minor
---

The plan review page (`plan:render`, and the Dev Center's review) shows each check in Japanese when it is switched to `ja`: the name, the message and the suggestion, in the **確認が必要な項目** panel and on the element's card, and the `pass` / `warn` / `fail` badges as 通過 / 警告 / 失敗. This covers every check the plan validator emits, plus the two advisories `plan:render` pins (the elements accepted without a behaviour, and the delegation forecast).

The English text and the check keys are unchanged. `plan:render --json`, `plan:approve` and `check --plan` print what they printed before, and the page in `en` reads as it did. A reason another part of the CLI words in English, such as why a command is refused or why a section could not be read, is quoted in English inside the Japanese sentence. A finding with no Japanese is shown in English.
