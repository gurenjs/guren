# Design principles

**Status:** Draft. Nothing here settles a decision until the maintainer confirms it. Two points are confirmed so far: protection against a permanent loss comes before principle 9, and an agent may decide alone to leave an option out under principle 9.

These principles decide the trade-offs that no RFC or written rule covers. When two of them pull apart, the earlier one wins. Cite a principle by its name.

## Using them

- Name the one or two principles that bear on the decision, and what each one rules out.
- A draft principle informs a decision. Only a confirmed one can settle it.
- An agent decides alone in one case: leaving out an option that no real plan, application or request needs yet (principle 9). It writes down the reason and what would reopen the question, and the maintainer may reverse it. Two things stay outside: protection against a permanent loss, and a gap that would not show. Every other call goes to the maintainer, with the principle's answer as the recommendation.
- A principle never overrides an accepted RFC and never replaces a person's step, such as a release, a plan approval or a merge.

## 1. Say only what was checked

**Rule:** When a check cannot read, import or resolve something, it says so and never reports a pass. No check guesses, and no model decides one.

**Gives up:** Green runs, and the defects a good guess would have caught.

**Stops at:** Unknown does not always mean blocked. A new mutating route with no authentication stays at medium in `change:lane`, because raising each one to high would stop every plan that adds a public form. Models are welcome outside the checks: drafting a plan, driving a browser, or a reviewer that may raise a lane.

**Rules out:** Reading `orderBy` in the source and calling the order verified. Linking docs to code with a model in a CI gate.

**From:** RFC 0004, RFC 0026 §2, RFC 0040 §1 and §3 (maintainer, 2026-11-15), RFC 0046, RFC 0048 question 4 (maintainer, 2026-12-09).

## 2. The author does not vouch for the work

**Rule:** Whether work is done, verified or approved is read from the code, a fresh run or another person. A claim from whoever did the work is never the evidence.

**Gives up:** CI time spent computing again what a local run already knew, and one stop for a person on each planned change.

**Stops at:** One stop is enough, and it belongs at the plan. In a repository with one owner, Guren claims no separation between the owner and the owner's agents. The Dev Center may run an approval from a button, since an agent with a shell could already run the command.

**Rules out:** Committing plan state so that a pull request shows its steps as verified. Counting a reviewer model's approval. Letting a caller approve its own request.

**From:** RFC 0030, RFC 0040 §8, §12 and Alternatives (maintainer, 2026-11-13 and 2026-11-14), RFC 0042, RFC 0043.

## 3. Refuse what cannot be undone, report the rest first

**Rule:** Refuse when the harm is permanent, when a failure would look like success, or when a refusal costs only a rewrite. For everything else, report first and block once the data supports it. Protection against a permanent loss is built before anyone has lost anything.

**Gives up:** Some mistakes pass with only a warning for a while, some setups that seemed to work now fail loudly, and some protections turn out never to be needed.

**Stops at:** A stable major. `db:migrate` refuses an unacknowledged destructive migration today, while boot only warns until the next major. Harmless input is dropped quietly: a primary key sent back by a form is stripped, a credential column throws.

**Rules out:** Accepting `visibility: 'private'` on a public bucket and doing nothing. Making review lanes a required check before the shadow numbers exist.

**From:** RFC 0006, RFC 0009 §1.3 (Draft, shipped), RFC 0034 question 1 (Draft, shipped; maintainer, 2026-10-18), RFC 0040 §8, RFC 0047 question 4 (2026-12-07), RFC 0048 question 5 (maintainer, 2026-12-09). Building the protection first: maintainer, 2026-12-30.

## 4. Nothing turns on by being present

**Rule:** A package, a file or a route gains an effect only when the application's own code names it. Protections are the opposite and start on.

**Gives up:** A line of wiring for each feature, and the confusion of a feature that is installed but off.

**Stops at:** Writing the line. A generator, `guren plugin` or the scaffold may write the wiring, as long as the application keeps it where a reader can find it.

**Rules out:** Registering providers found in `node_modules`. Exposing every route as an agent tool. Turning each destructive tool into one that asks for confirmation on upgrade.

**From:** RFC 0001, RFC 0002, RFC 0005, RFC 0015, RFC 0016, RFC 0027, RFC 0042.

## 5. Read it from the application

**Rule:** When the application already states a fact, Guren reads it there. A second copy that could disagree is refused, even when it would be more flexible.

**Gives up:** Freedom for the author, and the cost of building and keeping the reader.

**Stops at:** Intent. What the code cannot say is declared once and then checked: which routes an agent may call, the order a list should have, why a decision was made.

**Rules out:** Tool classes that repeat a route's schema. A separate routes file for prototypes. Labels on GitHub issues that repeat a link the docs already hold. A task list written by the model beside the plan it came from.

**From:** RFC 0016, RFC 0018, RFC 0021, RFC 0030, RFC 0046 (the exception).

## 6. One way, kept in full

**Rule:** When a better way arrives, everything moves to it. Two ways of doing the same thing with no end date are refused.

**Gives up:** Small migrations. The work comes up front, and some options people ask for never exist.

**Stops at:** Released API. The old way stays as a shim through the deprecation window, and stays for good where it is the escape hatch, as the custom session store is. Two deploy targets with different runtimes are two packages, because one package with modes would hold two contracts.

**Rules out:** Moving one MCP endpoint to the new SDK and leaving the other. A second test runner for behaviour specs. A separate migration path for browser runs in three dialects.

**From:** RFC 0020, RFC 0023, RFC 0025 (Draft), RFC 0028 (maintainer), RFC 0033 questions 14 and 18 (maintainer, 2026-11-15), RFC 0045.

## 7. Own what only Guren knows

**Rule:** Guren builds what depends on the application's meaning: its routes, policies, contracts and plans. Model calls, agent runners, reviewers, queues and hosting go to the tools that already do them.

**Gives up:** Control over those tools, and a gap whenever one of them lacks something.

**Stops at:** A dependency that costs more than it saves. Write it here when the dependency would bring a second container or a second route to the database, a second set of design tokens, or little code and no active maintenance.

**Rules out:** A Guren approval bot, a hosted dashboard, a task queue with its own runner. Reading or deleting another tool's cache files.

**From:** RFC 0018, RFC 0029, RFC 0033 questions 15 and 16 (maintainer, 2026-11-15), RFC 0040. For the exception: RFC 0009 §1.2 (Draft, shipped), RFC 0029, RFC 0036.

## 8. What some apps need is a plugin

**Rule:** A dependency that only some applications use lives in a plugin, even when putting it in the core would save an install step.

**Gives up:** One more install, and one more version range to keep correct.

**Stops at:** A plugin that would have to carry its own copy of something the core owns, or could not reach what it needs. `Controller.view()` was drafted as a plugin and moved into the core for that reason.

**Rules out:** Markdown rendering, the AI SDK or a platform's storage driver inside `@guren/server`.

**From:** RFC 0009 (Draft, shipped), RFC 0012, RFC 0016, RFC 0029. For the exception: RFC 0014 (maintainer, 2026-08-25).

## 9. Build for the first real case

**Rule:** Leave an option out until a real plan, application or request needs it. Write down what would reopen the question.

**Gives up:** A second release or another plan version when the case arrives, and a user who meets "not yet".

**Stops at:** Silence, and harm that cannot be undone. An option may wait only if its absence shows. A `null` in an ordered list already fails as unreadable, so the option for it can wait. A paginated list would have passed for a row on page two, so that case was built at once. Protection against losing data never waits for a first case (principle 3).

**Rules out:** Relative times in seeded rows before a plan needs one. A plan section for console commands before a plan changes one. A `service` node in the graph that no application has asked for.

**From:** RFC 0018 question 5 (maintainer, 2026-09-06), RFC 0044 question 2, RFC 0046 questions 2, 4 and 6 (maintainer, 2026-12-03 and 2026-12-04), RFC 0047 question 2, RFC 0048 question 2 (maintainer, 2026-12-09).

## Changing this file

An agent may propose a change with the decisions behind it. The maintainer makes it. When the maintainer overrules an answer that a principle gave, the principle's wording is the first thing to fix.

| Date | Change |
| --- | --- |
| 2026-12-29 | First draft, from RFCs 0001 to 0048. Not confirmed. |
| 2026-12-30 | Principle 3 comes before 9 for a loss that cannot be undone. Confirmed by the maintainer. The rest of the order is still a draft. |
| 2026-12-30 | Agents may decide alone to leave out an option that nothing needs yet. Decided by the maintainer. No other kind of call is delegated. |
