# Decision log

Dates: all work was done on December 22, 2026. "Owner" is the person who directed the project. "AI" is Claude, which wrote the code and made choices the owner did not specify.

| Decision | Why | What it cost | Made by |
| --- | --- | --- | --- |
| Build around one question: what needs me today? | It was the stated goal. Every screen is judged by it | Reports and settings are harder to find | Owner |
| Rank late and due-today items first, with contract deadlines ahead of ordinary tasks | A missed deadline can cost a client money. A late phone call usually does not | An older small task can sit below a newer deadline | Owner set the order, AI added the deadline rule |
| Show a closing date on Today even when no task exists for it | Imported deals have dates but no tasks, and would be missed | A small special case in the rules | AI |
| Confirm or skip every template deadline, with no "confirm all" | Wrong dates are the costliest error here | More taps | Owner required review, AI left out the shortcut |
| Require a decision on each possible duplicate | Silent merging could overwrite a real deal | A slower import | Owner required review, AI chose to block until decided |
| Keep unreadable import values as a note and never guess | A visible gap is safer than a wrong date | Some cleanup by hand | AI |
| Cut four tabs to three and fold secondary sections | The owner found the app crowded after new features were added | One extra tap for documents, notes and reports | Owner asked, AI designed |
| Navy and white, with one color per stage | The first two designs looked like a consumer app, not a brokerage tool | Two redesigns | Owner |
| Private workspace link in place of accounts | Reviewers need no login, and visitors must not see each other's deals | A lost link means lost data, and a shared link gives full access | AI |
| Cloudflare Worker with a SQLite database | Data survives redeploys, and it deploys in one step | Tied to one host, though the SQL is standard | AI |
| One document per deal, merged on save with a version check | A phone and a laptop can edit the same deal | No database-level queries. Fine for hundreds of deals | AI |
| No framework or build step | Easy to run and read | Screens are built from text templates, so all data must be escaped by hand | AI |

**Left out on purpose:** push notifications, calendar sync, team accounts and photo storage.

**Would do next:** real accounts, a daily summary message, and a trial with a working agent's own spreadsheet.
