# CSA Practice Exam — interactive web app

<!-- badges:start -->
[![license](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/IvanBBaev/CSA/deploy-pages.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/IvanBBaev/CSA/actions/workflows/deploy-pages.yml)
[![last commit](https://img.shields.io/github/last-commit/IvanBBaev/CSA?style=flat-square&logo=git&logoColor=white&label=last-commit)](https://github.com/IvanBBaev/CSA/commits/main)
[![live demo](https://img.shields.io/badge/live%20demo-online-brightgreen?style=flat-square&logo=githubpages&logoColor=white)](https://ivanbbaev.github.io/CSA/)
[![questions](https://img.shields.io/badge/questions-408-blue?style=flat-square)](site/questions.json)
[![build](https://img.shields.io/badge/build-none-success?style=flat-square)](#run)
[![vanilla JS](https://img.shields.io/badge/vanilla-HTML%20%C2%B7%20CSS%20%C2%B7%20JS-f7df1e?style=flat-square&logo=javascript&logoColor=black)](site/app.js)
<!-- badges:end -->

A dynamic, browser-based quiz built from the `csa.pdf` SecExams question dump
(ServiceNow **Certified System Administrator**).

408 questions: 338 single-answer and 70 multi-answer ("choose two/three/four/…").
Either type can be toggled off on the start screen.

## Features

- **Practice mode** — instant per-question feedback (correct answer highlighted).
- **Exam mode** — answer everything, then get scored.
- Single- and multi-answer grading (exact-match).
- Configurable session: number of questions, included types, shuffle questions /
  options.
- Question **overview grid**, **flag for review**, prev/next navigation, timer.
- **Score screen** with verdict (passing mark 70%), per-question review, and
  "retry wrong only".
- Progress, best score and attempt count persisted in `localStorage`
- **View scores as a table** below the chart lists up to 30 recent results in order,
  with the attempt number, date when available, score and 70% target status.
  (resume an interrupted session). The overview saves your current position.
  Starting over asks before replacing a saved quiz, including flagged questions.
- Keyboard shortcuts: `A–K` select · `→`/`Enter` next · `←` back · `Shift+F` flag.
  Plain `F` flags a question only when there is no option F. Pressing Enter on
  a button activates that button. Shortcuts act once per key press.
  On the last question, the next-question shortcut focuses Finish. Press Enter or Space on Finish to submit.
- Light/dark theme.

Everything is client-side (vanilla HTML/CSS/JS + a static `questions.json`);
there is no backend or build step.

## Scoring

The practice app uses a 70% pass mark on answered questions. Skipped questions are counted separately.
The result shows the number of correct answers needed for this attempt.
If you skip every question, choose **Answer skipped questions** to try again.
The verdict uses the exact fraction. For example, 16 correct answers out of 23 stay below the pass mark,
even though rounding to the nearest whole percentage would show 70%. Existing history is left intact.
A score just below the 55% review threshold stays below it. A result of 218 out of 219
shows 99.5%, and a single correct answer out of 408 shows 0.2%.

Run the offline scoring tests with `node --test --test-concurrency=1 tests/score.test.cjs`.

## Score changes by topic

From the start screen, open **Compare two graded attempts** to compare saved
scores without taking another quiz. Pick the later attempt first. The earlier
list includes only older attempts with recorded topic counts. Quizzes with no
graded answers stay in the score table and never supply a comparison baseline.

By default the results page compares the current score with the previous
attempt if both were graded. Use **Compare with** to pick an earlier attempt,
including after a skipped quiz. The table sorts topics by
the size of their contribution to the change, up or down. If reports contributed
one correct answer out of four graded questions and then two out of five, their
contribution rose from 25 to 40 percentage points, a gain of 15. A change in the
mix of questions can move the result. Skips are excluded, and a multi-select
question counts once. Values are rounded for display only.

A recognized topic label takes precedence. Otherwise the app estimates a study
group from the question wording, with separate mixed and unclassified groups.
They are local study aids. Topic counts accompany up to 30 recent results in
browser storage and score backups. Each breakdown is linked to its attempt
number. Older histories still load.
After restoring one without topic counts, finish two graded attempts to compare.

## Moving through the question overview

Use **Go to question** to jump to a number in this quiz, including a
question outside the current filter. Numbers follow the shuffled order.
Press Enter or choose **Go** to open the question. Escape leaves your
position and answers unchanged.

Tab into the question numbers once. Use arrows to move between visible
questions and Home or End to reach the first or last match. Press Enter to
open a question or Escape to close the overview. Moving focus leaves the
current question and its answers unchanged. With letter shortcuts enabled,
Shift+F changes the flag of the focused number.

## Keyboard layout

The default **Letter shortcuts** setting uses typed letters. Choose **Physical keys**
to use A–K and Shift+F at their US keyboard positions on another layout.
If your browser cannot identify key positions, typed letters still work.
Choose **Off** to reserve letters for assistive tools. The arrows, Enter,
Escape and button controls still work. This preference stays on this device
when you transfer a quiz.

## Using more than one tab

The browser keeps one resumable quiz. If another tab changes or finishes it,
the older tab stops saving progress. Finish there to review your answers
without recording a second score, or go home to resume the saved quiz.
Starting over or retrying missed questions asks before replacing a saved attempt.
If the browser saves a score but cannot remove the completed attempt, the
local history keeps its identifier so a reload cannot grade it twice.
Downloaded history excludes this identifier.

## Saved results

The chart uses the latest consecutive valid scores, up to 30. Dates are aligned
with the most recent scores, including after a restore from an older browser.
A damaged entry cannot stop grading. Backup imports still require valid data.

For new attempts the table also lists correct, wrong and skipped answers.
Only graded answers count towards the percentage. **None graded** means
every question was skipped. History downloads include these counts when
available. Older scores keep their original numbers and dates.

## Practice by topic

**Remove duplicate questions** keeps a repeated prompt when its choices
or the correct answers differ. It also keeps questions with different
illustrations or alternative text. Changing only the option order does
not create a new question. Line breaks and repeated spaces in choice labels count as a single
space. Letter case still matters. The first matching copy stays in the pool.

Choose **Study topic** before starting to use one of the groups shown in
results. The count updates with the other filters before the question limit
and shuffle apply. **All topics** clears this filter. A saved quiz keeps its
original questions even when another topic is selected.

Select **Only questions with illustrations** to combine image practice with a
topic or question type. **Practice missed illustrations** on the results screen
starts a practice set with only incorrect and skipped illustrated questions.
Choose **Actual size** in a review to inspect an illustration without leaving
the answer. Scroll with the arrow keys or touch. Press Escape to fit the image
again and return focus to the button. The full-size link still opens a new tab.

On the results screen, choose a topic to retry its incorrect and skipped
questions with immediate feedback. Topics are estimated from question wording. The largest set appears first.
The retry keeps question order, flags and shuffled choices. Previous answers
and the timer reset. Selecting a set does not add another score until you
finish it.

## Quiz time

To move an unfinished CSA quiz, pause and select **Download quiz**. The file
keeps the order, your answers, flags, feedback state and time, including
unsaved changes in this tab. It contains no question text or score history.
Keep it private. On the start screen use **Restore a paused quiz** to
import a matching file up to 256 KiB. Only a confirmed restore with working
browser storage replaces the saved quiz. Select **Resume** to continue.

While a file is opening, **Cancel quiz import** or **Cancel history import**
lets you choose another file immediately. Leaving the start screen also
cancels the pending import. A late file cannot replace your selection.

**Discard saved quiz** removes the saved attempt in this browser after
confirmation. Scores and preferences stay intact. If a quiz can no longer
be opened, choose **Remove unusable saved quiz**. Starting over also asks
before replacing an unreadable quiz. If the quiz is saved only in this tab,
resolve the storage warning first.

Resume shows the saved mode, question position and elapsed time. If another
tab replaces the attempt before you open it, review the updated details
and choose Resume or Open saved quiz as a copy again.

Use **Open saved quiz as a copy** beside Resume to try a different answer
without changing the original attempt. The copy opens paused, with the
same order, flags and elapsed time. Updates to questions affect only the
copy after confirmation. The score and retries stay out of your history.

Select **Open a copy** before choosing the file to keep your saved quiz
and scores intact. This also works when browser storage is blocked. The
copy opens paused. Its retries stay in this tab too. Use **Download quiz**
during a pause to keep a copy of your latest answers before leaving.

Choose **Pause** to hide the current question and stop the clock. **Continue
quiz** returns to the same answers and flags without changing the order.
**Return home** takes you to the start screen. If another tab has replaced
your attempt, leaving it requires confirmation.

Time runs while the quiz is open, including when a browser delays timer
updates in another tab. Switching tabs saves your progress. If you navigate
away and the browser restores the page from its Back or Forward history,
the quiz stays paused until you continue. Time on the other page is excluded.
Returning home stops the clock. Resuming carries
over partial seconds, so opening the same attempt again never rounds each
visit down to zero. A new attempt starts at zero.

## Limited browser storage

Choose **Try saving again** when browser storage becomes available. The app
can save pending answers, completed scores and theme changes independently.
It keeps a conflicting copy in this tab if another tab changed the saved
data. Download the history before closing a tab with unsaved scores.

On the start screen, each conflict has its own **Use browser** button.
Choose it to discard only that change in this tab after confirmation.
Download the history or pause and download your quiz before doing so if you
want both copies. If the browser copy changes again, retry before choosing.

If browser storage is blocked or full, keep the tab open. You can finish and
review the quiz. A notice appears when some changes only last in this tab.
Reloading may bring back older scores or answers. You can still download your
history. Restoring a backup requires working browser storage.

## Local history backups

Open **Back up or restore scores** on the start screen. Download a JSON file to keep
the most recent 30 results, recorded dates, lifetime attempt count and best and worst scores.
A restore accepts a CSA backup up to 32 KiB and replaces these statistics after you confirm.
It leaves the current session and theme alone. The file stays local and contains no question
text, answer choices or session data.

## Run

The app fetches `questions.json`, so it must be served over HTTP (opening
`index.html` from the filesystem is blocked by the browser's `file://` policy):

```bash
cd site
python3 -m http.server 8765
# open http://localhost:8765/
```

## Files

```
site/
  index.html        app shell
  styles.css        styling (dark/light)
  app.js            quiz engine
  questions.json    408 parsed questions (generated)
  images/           illustrations used by the questions
question_images.py  image filenames and alternative text by question number
build-questions.py  rebuilds questions.json from csa.pdf
csa.pdf             source question dump
```

## Regenerating the data

The importer checks that each answer refers to a distinct option and that
a multiple-answer question has at least two keys before writing the bank.
The browser checks the keys, image paths and descriptions before using a
saved quiz. A failed load leaves the current answers and scores unchanged.
If an illustration fails to load, its description remains available. Select
**Retry illustration** in the quiz or the review to reload only that image.

`build-questions.py` resolves paths from its own directory for both a rebuild and `--check`. A rebuild replaces the saved bank only after the new JSON file closes successfully.

Requires `poppler` (`brew install poppler`) for `pdftotext`.

```bash
python3 build-questions.py --check   # check saved keys and illustrations without the PDF
python3 build-questions.py      # -> site/questions.json
```

The read-only `--check` command needs only Python. It rejects duplicate JSON
members or question numbers, unusable options, conflicting selection counts
and keys that do not match the available answers. It also checks the image catalog. A failed check exits with
a nonzero status and leaves the saved bank unchanged.

The builder adds the illustrations and their alternative text after parsing the PDF.
It checks each mapped question, image file and description before writing the bank.
Run `python3 question_images.py` to check the saved bank without Poppler or the
PDF. It compares all image paths and descriptions with the catalog, checks the
spelling and case of each nonempty file, and reports missing or unexpected
illustrations without rewriting any files.
Run `python3 -m unittest discover -s tests` for the synthetic illustration and key tests.

Page-number entries in the contents are ignored. Repeated questions must
agree on the prompt, options and answers before the bank can be replaced.
The parser splits on `Question #N` headers, separates the question text from the
lettered options (A–K), and reads the correct set from the `Correct Answer:`
block, including compact, spaced and comma-separated letters. Inline
`(Correct Answer)` markers stay with wrapped options. It validates that
options are contiguous, that the correct set is a subset of the options, and that
"choose N" counts match.

## Support

This app is built and maintained in my own time. If it's useful to you, please
consider supporting its continued development — every tip is genuinely appreciated.

- **[GitHub Sponsors](https://github.com/sponsors/IvanBBaev)** — one-off or
  recurring, with no platform fee taken out (the preferred option).
- **[Ko-fi](https://ko-fi.com/ivanbbaev)** — quick one-off support; it also
  accepts **PayPal**, so it's the fallback for anyone without a GitHub account.
- **[Donate (Donatree)](https://donatr.ee/ivanbbaev/)** — a no-account donation
  page (card, PayPal and more) for a one-off tip.

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=flat-square&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/IvanBBaev)
[![Support on Ko-fi](https://img.shields.io/badge/Ko--fi-Support-ff5e5b?style=flat-square&logo=kofi&logoColor=white)](https://ko-fi.com/ivanbbaev)
[![Donate via Donatree](https://img.shields.io/badge/Donate-Donatree-22c55e?style=flat-square&logo=liberapay&logoColor=white)](https://donatr.ee/ivanbbaev/)

## Navigate the review

Choose **Jump to answer** and **Show answer** to go straight to an incorrect,
skipped or flagged question. Each entry shows its position in that attempt
and its original question ID. From **Review answers**, press **Down** to
focus the first answer. **Up** and **Down** move between answers, **Home**
and **End** jump to the ends, and **Escape** returns to the question picker.

Choose **Show remaining correct answers** to review unflagged correct
answers too, even after a perfect score. This opens the first additional
answer and keeps your earlier practice selections. Flagged answers appear
only once.

Use **Include in practice** to combine questions from different sections.
Choose a topic and **Add to practice** to include its incorrect and skipped
questions from this attempt. Adding a group keeps any other selections.
**Clear selection** resets the list without changing the grade.

To practise without adding more scores to your history, choose **Keep retries
in this tab** on the results screen before starting a retry. The original
result stays as it was. Retry progress and scores stay in the tab, even on
further retries. A quiz saved by another tab is left in place.
When the answer itself has focus, press Space to toggle its checkbox without
leaving the answer. You can move on with the arrow keys.
Press **Escape** from a checkbox to return to the picker. **Practice selected
questions** starts a fresh practice set in the original quiz order, keeping
the flags and option order but clearing answers. A copy stays a copy.

Use **Download blank practice set** to keep just your selection for later.
The file preserves the question and option order without answers, flags,
scores or the original timer. Open it with **Restore a paused quiz** on the
home screen. Choose **Open a copy** to keep the practice separate from a
saved attempt. The questions must still match this CSA bank.

## Review flagged questions

Flag questions during a quiz to revisit them after grading. Incorrect and
unanswered questions keep their flags in the regular review. Correct flagged
answers have a separate section, with links to full-size images.
**Retry flagged questions** starts a fresh attempt in the same mode with
just those questions, no saved answers and no flags. Retrying wrong answers
still includes only graded mistakes. Both retries keep the displayed choice
order for each included question, including when you pause and resume.

## Retry a failed load

If the question list cannot be loaded, choose **Try again**. The app requests
a fresh copy without reloading the page. A stalled request times out after
20 seconds. A failed request keeps stored scores and answers. A successful retry focuses **Resume** when a saved quiz is
available and **Start** otherwise.

## Find unfinished questions

Use **Overview → Next unfinished** to return to a skipped question in quiz order.
Filter **Overview** to **Unfinished** or **Flagged** without renumbering questions.
In **Flagged**, **Next flagged question** visits each flag in quiz order,
including questions you already answered. It wraps to the first flag.
With selection counts on, choose **Check counts** to revisit only multi-select
questions with too few or too many choices. **Next count to check** skips
blank questions and checked practice answers. It never evaluates which
choices you selected.
Unfinished uses your selection count setting, so hidden answer lengths stay hidden.
Press Escape to close the overview. Reopening it shows all questions.
With **Show number of correct answers** enabled, the overview also marks
questions with too few or too many selections. The exam asks before grading
those answers. Turn the option off to hide count hints everywhere. Grading
still checks the exact set of selected letters. If a recovered answer
repeats a letter, the counter shows the distinct visible choices and
asks you to clear and reselect. A repeated letter cannot earn credit.

## Clear an answer

Use **Undo selection** and **Redo selection** to step through up to 32 option
changes per question before checking it. With focus on the prompt, an option
or either edit button, use Ctrl+Z (Command+Z on Mac) and add Shift to redo.
These keys follow the shortcut setting. Leaving a question preserves both
directions. A new selection discards its pending redo steps. Clearing the
answer, checking it or reloading ends the edit history.

Use **Clear answer** to leave a choice question unanswered, even after
selecting a single option. **Restore answer** brings the selection back
until you choose a new option or leave the attempt. The question keeps its
flag and option order. A checked practice answer stays locked. Only the
current selection is saved when you leave or download the quiz.

## Return to skipped questions

Choose **Answer skipped questions** on the results screen to start a separate
attempt containing only questions you left blank. The app keeps their order,
flags and quiz mode. Shuffled answer choices keep their positions. Your previous score stays in history.

## Resuming after a question update

A saved quiz records a short revision code for each selected question. When a
prompt, answer choice, image reference or answer key changes, **Resume** shows how many questions
need a fresh answer. Confirm to reopen the first updated question. Other answers,
flags, elapsed time and question order stay intact. Cancel to leave the save
untouched. Older saves acquire revision codes on their next successful resume.

When a question leaves the bank, **Resume** shows how many questions remain.
Confirm the shorter quiz to keep answers and flags on the remaining questions.
Cancelling leaves the original attempt untouched. If all questions are gone,
the quiz cannot resume. Starting a new one still asks before replacing it.
Imported quiz files require a complete match.
