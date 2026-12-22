# AI log

**Tool:** Claude (Opus 5.6) in the Claude app, December 22, 2026. The full list of requests is in [AI_HISTORY.md](AI_HISTORY.md).

**Who did what.** The owner wrote the product brief, reviewed each version in the app, and sent back changes. Claude wrote all of the code, tests and documents, including this log. The owner did not write code by hand.

## What the owner corrected

| Feedback | Change |
| --- | --- |
| Large white space on Today, unappealing on mobile | First redesign |
| Still not professional enough for real estate | Second redesign, in navy and white |
| Pipeline did not feel like a phone screen | One stage at a time in short rows, in place of a sideways board |
| Too many tabs and sections | Three tabs, with secondary sections folded |
| Menu button opened but did not close | A true open and close button |

## Mistakes the AI made, and how they were found

| Mistake | Found by |
| --- | --- |
| A new "quick add" action replaced the reschedule buttons, which shared its name | An existing browser test failed |
| A title band made the page wider than a phone screen | A phone-size test could not tap a button |
| The menu button did not close the menu | The owner |
| The first hosted version could not save data for people who were not signed in | Checked against the submission requirements |
| Moving the rules into their own file broke the import screen | The browser tests. The unit tests had passed |
| The server file would not start on the real runtime | The end-to-end test. The unit tests had passed |

## How the output was checked

- 31 automated tests on the rules and the API
- A 10-step end-to-end test on a phone-sized screen, including a server restart
- A record saved on the live site was still there after a redeploy
- Screenshots reviewed by Claude after each design change, and by the owner in the app

## What was not checked

- A physical phone, or a real agent's spreadsheet
- The template day counts against any contract or state rule
- Screen reader use, beyond labels and keyboard focus in the code

**Lesson:** unit tests alone missed two failures that would have broken the app. Running the whole flow on the real runtime caught both.
