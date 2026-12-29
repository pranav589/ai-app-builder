# Plan: investigative bug fixing

Written 2026-12-28. Status: **step 0 done for local apps; the investigator is on hold** because of its result
(section 9). Work one step at a time and stop after each one with its result.

## 1. Goal

When a creator says "Accept does nothing", Tendril should do what a developer does: open the app, make the bug happen,
find the cause, fix it, and check that the same steps now work. It should never say "fixed" without that proof.

Not in this plan: changing first builds, a general "do anything" agent, or automatic fixing without a request.

## 2. What happens today

A bug report takes the same path as "make the title bigger":

1. The router labels it `edit` and picks screens (`agent/router.ts`). "Edit with AI" on a screen skips the router.
2. `runVerifiedEdit` sends those screens and their direct imports in one prompt (`verify/context.ts` `selectFiles`).
3. The model must answer with a change in one turn. Its tools only record what it wants to write; it can't look at anything
   (`verify/tools.ts`, `maxTurns: 1` in `verify/coder.ts`).
4. The checks prove the code is valid and renders. **Nothing checks that the reported bug is gone.**
5. "Still the same" starts again, with the recent chat as the only memory.

### Gaps found in the code

| Gap | Effect |
|---|---|
| The model can't read other files, search, or use the app | It guesses the cause |
| `gateModel` removes access rules, and everyone is one signed-in "Sample User" (`gates/render-host.ts`, `app-backend/memory.ts`) | "Meera can't accept Ravi's request" can't happen in our tests |
| Apps that talk directly to Supabase have no network in the checks, so their hooks are only checked while loading (`docs/architecture.md`, "Gates") | Flows and layout descriptions tell us little about connected apps, which is where the hardest bugs are |
| Failed data calls and console errors are not collected; only crashes are | The best clue is thrown away |

### What we can reuse

- `openPhone`, `runStep`, `runFlows`: drive the real app in Chromium.
- `eval/feature-tester.ts`: already lets a model use an app one tap at a time and reads the screen well.
- `verifyChange` and `applyChangeSet`: every fix still goes through the same gates.
- `app-ops.ts`: applies access rules to the in-memory backend once the model it is given has them.
- `schema-sql.test.ts`: already runs our generated Supabase rules on an in-process Postgres (PGlite) as Alice and Bob.
- Device errors, versions, usage records, `waiveRun` (failed work is free).

## 3. How it will work

```
bug report -> reproduce -> find the cause -> fix a copy -> replay the same steps -> save + explain
                  |                              ^    |
                  | can't reproduce              +----+ still failing (within budget)
                  v
          ask one specific question
```

### The test copy ("lab")

One private copy of the app stays open for the whole investigation. It has sample data only, two people (Meera and Ravi)
who can be switched between, and the app's real access rules. After each action it returns what is on screen, crashes and
console errors, failed data calls with the reason, and which records changed.

It **never** connects to the creator's real Supabase project, and never sends real payments, pushes or AI calls.

### Tools for the model

| Tool | Does |
|---|---|
| `search_code`, `read_file` | Look anywhere in the app, including read-only platform files |
| `read_context` | Data model, access rules, recent phone errors, and what the last few edits changed |
| `use_app` | Tap, type, open a screen, or switch person; returns what the lab saw |
| `set_check` | Saves the steps that show the bug, ending in what should or should not be seen |
| `try_fix` | Applies a change to the copy and runs the existing gates; failures come back as text |
| `finish` | Ends with: fixed, can't reproduce, needs an answer, or can't be done |

### Rules enforced by code, not by the prompt

1. **Proof before saving.** The saved check must fail on the original app and pass on the fixed one.
2. **The check is locked** once it has failed on the original. A fix can't pass by weakening it.
3. **Nothing else breaks.** Plan flows that passed before must still pass.
4. **All existing gates still apply**, and one fix is one version, so undo works as now.
5. **Budget:** 12 model turns, 3 fix attempts, 3 minutes. At the limit, nothing is saved.
6. **Can't reproduce means don't claim a fix.** Ask one specific question. If the code shows a clear cause anyway, offer the
   change and say plainly that it could not be confirmed.

### What the creator sees

Progress lines such as "Trying it as Meera", "Found the cause", "Checking the fix". Then, for example:

> Accept was blocked because only the person who sent a request could change it. Book owners can now accept or decline.
> I checked it as Meera: Ravi's request now shows Accepted.

### When it runs

- A new router route, `bug`: something that should work doesn't. Wanting something different stays `edit`; unsure means `edit`.
- "Still the same" after any edit.
- "Fix it" after we report a broken flow.
- "Fix this error" from a phone, when the file is unknown or the first quick repair failed.
- "Edit with AI" on a screen must make the same bug-or-edit choice, since it skips the router today.

## 4. Steps

### Step 0: a bug test set, before building anything

Take saved working apps and break them in 18 known ways: 12 in local apps, 6 in connected ones. Base them on bugs we really
had: wrong category shown, nothing saved, list not refreshing, wrong id opened, wrong time, Accept refused, another
person's items under "My shelf", a wrong column name. Each has a plain-language complaint, and a **hidden** check the
model never sees.

Run today's edit path on it to get the number to beat.

**Done when:** every bug fails its hidden check, the original app passes it, and we have a baseline. The 6 connected checks
are written now, but can only run after step 4.

### Step 1: the lab, for local apps

- New `verify/lab.ts`, keeping one phone open. Move the screen reader out of `eval/feature-tester.ts` and share it.
- Collect console errors, failed data calls and record changes.
- Close it on finish, cancel, crash and timeout. It uses the existing `phoneSlot` limit.
- **Short trial for step 4** (see there), because it is the biggest unknown.

**Done when:** scripted steps, with no AI, show all 12 local bugs.

### Step 2: the investigator

- New `verify/investigate.ts` (loop, budget, the rules above) and `verify/investigate-tools.ts`.
- One model turn per call, with the history kept by us: a gateway cutoff (~30 s) then repeats one turn, not the whole
  investigation.
- First, a very small paid probe: `messages-api.ts` can already translate tool results, but it drops the model's thinking
  between turns, and no agent here uses real multi-turn tools yet.
- Unit tests with a fake model for every rule in section 3.

**Done when:** it beats the baseline on the 12 local bugs. If it doesn't, stop and rethink before wiring it in.

### Step 3: connect it to chat

- Add the route and the triggers above, progress lines, and the final message.
- Save the tested cause and failed attempts on the message, so a second report doesn't repeat them.
- Switch: `INVESTIGATE=on|off`, off by default. If the lab can't open, use today's edit path and don't claim a check.
- Update `architecture.md` and `codebase-walkthrough.md`, plus `api-reference.md` if a response changes.

**Done when:** it works from the workspace, cancel and reload behave, and ordinary edits are no slower.

### Step 4: connected apps

The lab must answer the app's Supabase calls while applying the **real generated rules**. The trial in step 1 picks one:

| Option | For | Against |
|---|---|---|
| **A. PGlite plus a small stand-in for Supabase's data API** (preferred) | Runs our real SQL rules; no new service | We must imitate the queries our hooks use; anything else must be reported as "can't test this" |
| B. PGlite or Postgres plus the real PostgREST program | Closest to Supabase | Another process, with memory and startup cost |
| C. Swap in generic hooks with in-memory rules | Least work | Hides bugs in Supabase-specific code, such as wrong column names |

Sign-in is faked for the two test people. Sample records have no owner, as in a real new project.

Once this works, the normal build flows and edit checks should use it too. That may help more than the investigator itself.

**Done when:** all 6 connected bugs show up in the lab, and the investigator is measured on them.

### Step 5: decide and release

Run all 18 bugs three times, since one run is too noisy. Then test on one real connected app with two accounts, and measure
server memory during an investigation. Turn it on for your own account first, then everyone.

## 5. Targets for release

These are proposals; adjust them after the baseline.

| Measure | Target |
|---|---|
| Bugs fixed (hidden check passes) | At least 13 of 18, and at least 4 more than today |
| Says "fixed" when it isn't | At most 1 of 18 |
| Breaks another feature | 0 |
| Typical time | Under 2 minutes |
| Typical AI cost | Under ₹3 |

"Says fixed when it isn't" matters most: that is what makes people stop trusting the tool.

## 6. Cost

Today's edit-path coder calls average ₹0.47 and 14 seconds each (development database, last 14 days).

| | Estimate, not measured |
|---|---|
| One investigation on Haiku 5.5 | ₹1.5-3 |
| The same on Sonnet 5.6 (list price is 20 times higher) | ₹30-60 |
| Step 0 baseline | ₹10-20 |
| Step 2 development runs | ₹50-100 |
| Step 5, 18 bugs three times | ₹80-160 |

So **Haiku stays the default**. Better evidence should help more than a bigger model. Try Sonnet only on bugs Haiku fails in
step 5, and only offer it if it clearly fixes them.

## 7. Risks

| Risk | Answer |
|---|---|
| The model writes a check that proves the wrong thing | Fail-then-pass rule, plus hidden checks in the test set |
| Sample data doesn't contain what triggers the bug | The model can create records in the lab; otherwise ask the person |
| Phone-only bugs (keyboard, camera, iPhone behaviour) | Can't be reproduced in a browser: use phone errors and say it is unconfirmed |
| Payments, push, AI and schedules run on a server | Stubbed in the lab; the reply must say they weren't tested |
| Slow or heavy on the 4-core server | Counts as one run, uses the existing browser limit, measured in step 5 |
| A fix loosens an access rule too far | Any rule change is stated in the reply; the lab also checks that an unrelated person is still refused |

## 8. Decisions (approved by Pranav, 2026-12-28)

1. **Charging.** Charge only for a proven fix; failed or unconfirmed investigations are free.
2. **Access-rule changes.** Ask before saving a fix that lets more people see or change data.
3. **Order.** Local apps first. Section 9 now recommends changing this; that change is not approved yet.

## 9. Step 0 result (2026-12-28)

Today's edit path, on real saved apps with a bug in them. Run it with `npm run eval:bugs` in `backend/`: free, it proves the
set itself; `-- --live` sends the complaints through the real chat path and costs about ₹0.30 a bug.

| | Fixed | Said fixed, but wasn't | Broke something else | Cost |
|---|---|---|---|---|
| 12 ordinary bugs, one try each | 12 of 12 | 0 | 0 | ₹4.23 |
| 6 harder bugs, two tries each | 9 of 12 | 3 | 0 | ₹3.29 |

Harder means the cause is on another screen than the complaint, or the complaint gives little to go on. Four of the 18 are
bugs the generated apps really shipped with; the rest were planted. Typical time was 24 s, and 51 s for the harder ones.

**What this says**

- Section 2 was too harsh. For local apps today's path fixes most bugs, cheaply and quickly.
- `expense-payer` failed both times for one reason: the complaint names the Expenses list, but the cause is in the Add
  expense form. The model was never shown that file, changed the list instead, and said it was fixed.
- `chat-unread` failed one time of two. The wrong fix wasn't kept, so we don't know why; the script keeps them from now on.
- All 3 wrong fixes were reported as done. "I can't see any difference on the screen from this" was added to all 3, but also
  to most correct fixes, so it warns about nothing.

**What it doesn't say.** Connected apps, where the real "Accept does nothing" failure happened, are still untested. The set is
small, and most of the bugs were planted by the author of the checks, so 21 of 24 is not a rate to expect from real creators.

**The old target can't be met here.** "At least 4 more than today" is impossible for local bugs. The measure that is left is
wrong "fixed" claims: 3 of 24 today.

**Recommended order now**

1. Show the model every screen that writes the data the complained-about screen shows. Small, and it aims at `expense-payer`.
2. Stop adding "I can't see any difference" to fixes that aren't about looks.
3. Build the connected-app lab (step 4) and run the bugs below on today's path.
4. Build the investigator only if that shows today's path failing.

### After items 1 and 2 (same day, uncommitted)

The 6 harder bugs again, two tries each: **10 of 12 fixed, 0 wrong "fixed" claims, 0 broke something else, ₹6.53.**

- `expense-payer` is now fixed in the right file both times, and `chat-unread` both times (one needed a second message).
- `salon-day` went from 2 of 2 to 0 of 2, and nothing was changed: the router left out the Choose time screen, which it had
  included before, and the model asked the person to paste that file. So the earlier 2 of 2 was partly luck.
- For that, an edit whose reply names an app file it wasn't given now gets the file and one more free try (`filesAskedFor`).

Checked live afterwards (₹5.29), one or two tries each, so small numbers:

- The 12 ordinary bugs: 12 of 12 fixed, nothing else broken, 33 s typical (24 s before; one run each, so partly noise).
- `salon-day`: 2 of 2, but the router included Choose time again, so the extra try wasn't needed.
- `salon-day` with Choose time left out on purpose: 2 of 2. Both times the model asked for the file, got it and fixed it.

### Connected bugs to add once the lab exists

| Complaint | Cause | Hidden check |
|---|---|---|
| "Accept does nothing" | Only the person who sent the request may change it | As the owner, accept; the sender sees Accepted |
| "My shelf shows other people's books" | The list isn't limited to the signed-in person | Ravi's book isn't on Meera's shelf |
| "It says saved but nothing is there" | The save is refused and the error is hidden | The new item is there after reopening |
| "My friend can't see the plan I shared" | The read rule covers only the owner | As the friend, the plan is there; a third person is still refused |
| "The list never loads" | The hook asks for a column that doesn't exist | The sample rows show |
| "New requests don't show until I restart" | The list isn't refreshed after a change | The other person's request shows after going back |

## 10. Connected-app trial (2026-12-29): option A works

`eval/supabase-stand-in.ts` runs our generated tables and access rules on PGlite and answers the app's own supabase-js
requests; `eval/connected-phone.ts` opens a signed-in phone on it. No AI, no cost, no product code changed, and the
creator's real project address is replaced, so it is never contacted.

**Five real connected apps** (Shelfmate, Asana Pune, Reel Finder, Sunrise, Snapshelf) opened every screen signed in, with data
and no crash. One request type was not answered: `app-api`, the function that calls outside services.

**Shelfmate with three people** (now `eval/connected-tester.ts`, part of `npm run eval:bugs`): Meera lists a book, Ravi asks for it, Meera accepts, Ravi sees
it. The working app passes, the database holds the accepted request, and Kiran can neither read nor change it. All six bugs in
the table above fail at the expected step:

| Bug | What the lab reports |
|---|---|
| Accept does nothing | Meera's update changed 0 records |
| Owner never sees the request | The request is missing from Meera's list |
| Saved but nothing is there | 403, the rule on `books` refused the save (the app hid it) |
| Other people's books on my shelf | The shelf isn't empty for a new person |
| Wrong column | 400, `owner_name` not found |
| Not refreshed | The new book isn't on the shelf after saving |

Measured on the development laptop: 1-2 s to start a project alone (9 s with five at once), about 220 MB each, 7-12 s for a
three-person check.

**Not known yet**

- It hasn't been compared with a real Supabase project answering the same requests, so small differences are possible.
- Not imitated: upserts, `or` filters, counting, realtime, photo uploads, server functions, email confirmation. An unknown
  request is refused and listed, never guessed.
- 220 MB per project matters on the production server; starting from a saved empty database is faster (0.4 s against 1.2 s).

## 11. Today's edit path on the six connected bugs (2026-12-29)

Two tries each, ₹6.31. A fix also had to keep a stranger out. "Wrong column" became "sorts by a column that doesn't exist",
because the column gate now blocks the original.

| Cause | Bugs | Fixed | What happened otherwise |
|---|---|---|---|
| Wrong code | `books-shelf`, `books-column`, `books-refresh` | 6 of 6 | |
| Wrong access rule | `books-accept`, `books-request`, `books-save` | **0 of 6** | 4 wrong "fixed" claims, 2 "couldn't work out how" |

One `books-shelf` try was also marked as breaking "a neighbour can ask for it". It only changed My shelf and the other try
passed, so it may be a slow screen in the test rather than real damage; not confirmed.

**Two causes, both ours rather than the model's:**

1. **We throw correct rule fixes away.** For `books-accept` the model wrote a rule change on every try, and it passed all the
   gates. But a rule lives in the manifest, no file changes, and `verified-edit.ts` treats "no file changed" as "nothing
   changed": it retries, then says "I couldn't work out how to make that change". Applying the right rule by hand gives an
   empty `changed` list and an app where everything works.
2. **The model is never told the current rules.** `describeDataModel` lists fields and samples but not `access`, so for
   `books-request` and `books-save` it changed screens and hooks instead.

**So the investigator is still not the next step.** Fix these two first (with decision 2: ask before a change that lets more
people see or change data), then run the three rule bugs again.

### After the fixes (same day)

Rule-only changes are kept, the model sees the current rules, and a change that lets more people in is asked about first.

- **Live, ₹5.29, two tries each:** all 6 found the right rule and asked before saving; none claimed a fix. The eval script then
  failed to answer "yes" (it compared rules by key order), so it reported 0 of 6. That was the script, now fixed.
- **The "yes", through the real chat path and database, no AI cost:** the same three rule changes were put on a question and
  answered with "yes". All 3 were saved exactly, the bugs were gone, and strangers were still kept out.

### Checked afterwards (same day)

- **Run as one piece, ₹4.41:** complaint, question, "yes" and check in one live conversation, 5 tries over the three bugs. The
  rule was right, asked about and saved in all 5, and the reported bug was gone in all 5. **4 of 5 left the app fully working.**
- **1 of 5 damaged the app.** One `books-request` try took the slow route: the first message was answered as a question, "yes"
  became an edit with an extra badge, and that edit also rewrote the Requests screen. It dropped "or sent by me" from the
  list, so a borrower no longer sees their own requests, and the reply didn't say so. `books-save` also changed a file both
  times, rightly: it put back the error message whose removal was part of the planted bug.
- **The script called that try clean.** It compared with the broken app, where that step already failed. It now compares with
  the working app. Earlier runs had the same blind spot and didn't save their code, so they can't be judged again.
- **A new screen or feature can't open up existing records.** This was listed here as a gap, wrongly: a rebuild keeps every
  existing collection and its rules (`mergeDataModels`), and new screens can't change rules. There is a test for it now. The
  other side of that: a new screen that needs a wider rule is built without it, so its button would be refused until the
  creator complains and the edit path asks.
- **A real hole, closed:** after a "yes", the retry for a screen that looks the same could go further than what was agreed,
  unasked. It now asks again.
- Restoring an older version brings back that version's rules without asking.

### Fixes that take something away (same day)

Comparing what the screens show, the first idea, can't catch the damaged `books-request` try: connected apps are drawn without
their records, so both versions look the same. So `verify/loss-review.ts` reads the removed code next to the request instead.
If something people could see or do is gone and they didn't ask for that, the edit gets one go at putting it back, and what is
still missing is said in the reply.

- **The reviewer alone:** 28 of 28 right. It caught the real damage (3 of 3) and three planted losses, and stayed quiet on 19
  correct fixes and 3 removals or rewordings that were fine.
- **The real damaging change, put through the live edit path twice:** both times it was noticed, "or sent by me" was put back,
  and the rule fix was kept. An extra 11-16 s, only when something is lost.
- **Live, four bugs:** 4 of 4 fixed, nothing broken, no false alarm, 1.5-5 s extra each, ₹1.36.
- **Not measured:** how often it is wrong over many ordinary edits, such as redesigns that remove things on purpose.

### Redesigns, and a real Supabase app on the emulator (same day)

**Eight live redesigns, ₹7.22.** The loss check was right to put back search and filters in two of them and to report a missing
date in a third. Three problems, all fixed:

- **"Calm and simple, less stuff" ended as "I couldn't work out how".** Putting things back undid the whole redesign. Such a
  retry is now dropped. Run again live: the redesign is kept and habits can still be edited.
- **It flagged details the person had asked to drop** ("only show the cover and the title"). The reviewer's rules now cover
  redesigns and lists of what to keep. 47 of 48 checks right, twice; the 48th is a true remark about our own reference fix,
  which resets "settled" when an expense is edited.
- **"I can't see any difference" after rows were redesigned**, because the preview has nobody signed in and the list was empty.
  That also cost a needless extra run, even after a "yes". See `recordsHidden`; a "yes" never runs the model again now.

**Shelfmate on its real Supabase, Android emulator (Expo Go), ₹2.85.** With the "only the sender may change a request" bug planted:
Meera's Accept was refused as on the stand-in, the complaint led to the right question, "yes" changed the live rule, and Accept
then worked in the app that was already open. Ravi saw "Accepted". Forms kept the focused field and the Save button above
the keyboard. The app was put back to its earlier version afterwards.

**Still not tested:** an iPhone's keyboard, which needs a real iPhone.
