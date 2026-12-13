<div align="center">
  <img src="public/puppace_logo.webp" alt="PupPace logo" width="110" />

  # PupPace

  **A family app to track a puppy's pees, poops, meals, weight and health passport, and guess what comes next.**

  [puppace.vercel.app](https://puppace.vercel.app) · installable web app · English and French
</div>

React 19 · Vite 8 · HeroUI v3 · Tailwind 4 · Vercel serverless functions · Neon Postgres (Drizzle) · Google sign-in · Vitest

---

**Part 1, for the family:** [What it does](#what-it-does) · [Signing in](#signing-in-and-families) · [Dashboard](#dashboard) · [Logging](#logging-an-event) · [History](#history) · [Health passport](#health-passport) · [Settings](#settings) · [Phone, offline, updates](#phone-install-offline-and-updates)

**Part 2, for developers:** [Architecture](#architecture) · [Auth](#auth-and-permissions) · [Data model](#data-model) · [Caching](#caching-and-freshness) · [Local setup](#local-setup) · [Scripts](#scripts) · [Testing](#testing) · [CI/CD](#cicd) · [Known limitations](#known-limitations)

---

# Part 1: using the app

## What it does

- **Log** pees, poops, meals, weigh-ins and medication in one tap or one short form. Every log shows who made it.
- **Predict** the next pee, poop and meal from the dog's own history, with a countdown and a colour: calm, soon (amber), overdue (red).
- **Keep a health passport**: vaccines and dewormings with suggested booster dates, one weight timeline with an adult-weight estimate, and exports for the vet.
- **Share** it: everyone in the family signs in with Google and sees the same dogs and logs.

## Signing in and families

- Sign in with Google. Anyone with a Google account can sign up, with no approval: the first sign-in of a new person creates an active account, the **Admin** of a new household of its own, who adds the dogs and invites the rest of the family. An invite waiting for them shows on their dashboard. An account from before sign-ups were open (waiting for approval) becomes the Admin of a new household of its own at its next sign-in, never of the household it was in.
- The owner, or a family's Admin, can also **invite** someone by email (Settings > Members). An invite never moves anyone by itself: the invited person sees "<name> invited you to join their household" at the top of the dashboard, and joins with **Join** (or **Decline**). Join works only from a household with no dog and no other member; the app then drops the old household kept on the phone and opens the new one, as a member. The owner can instead invite someone into a **new household**, named in the invite: they join it as its Admin. The inviter always sees the same message, whether or not the email has an account. An invite nobody answers is deleted after 90 days, at the next invite anyone sends.
- Several families can use the same app: each household sees only its own dogs, logs and members. Apart from an accepted invite, only the owner moves an account from one household to another, and always after a confirmation.
- A session lasts 90 days and is renewed each time the app is opened. A removed account is sent back to the sign-in screen on its next request. An account the owner revoked is too, and the sign-in screen tells it its access was removed until the owner restores it.
- **Delete my account** (Settings > Members, everyone but the owner): deletes your account, your badge and the invites addressed to you; when you are your household's last account, also its dogs (deleted ones too), logs, health records and badges. It can't be undone. The app then returns to the sign-in screen, with nothing of the household left on the phone.

## Dashboard

Three cards, one per need, for the selected dog (pick the dog in the top bar).

| | Pee | Poop | Meal |
|---|---|---|---|
| Shows | countdown, clock time, ± margin, today's count, time since the last one, the reason | same | grams eaten / goal and meals (n of target), time since the last meal, the reason |
| One-tap buttons | ✓ Outside · Accident (screen readers: "Peed outside", "Pee accident indoors") | ✓ Outside · Accident (same, for poop) | Feed meal now (*suggested g*): opens the form on Meal |
| Soon (amber) | 20 min before | 30 min before | 15 min before breakfast, 30 min before other meals |

On a phone each card keeps its countdown and buttons with one line ("6 today · 31m ago"); a tap on that line opens the counts and the reason. Before a dog's first pee (or poop), or with none in the last 14 days, its card says "No pee yet. Tap Outside to start." with no countdown; before its first meal, the meal card never turns amber or red: it names breakfast with its time while that time is ahead and in the morning ("Next: breakfast ~07:30"), and says "Next: first meal" otherwise.

A one-tap log is timed at the tap and stored under your name; its toast names it ("Logged: Peed outside") and has **Undo**, which deletes it. A second log of the same type for the same dog within 5 seconds (a double tap, or Save pressed twice) is ignored ("Already logged"), unless the first one was undone.

### How the guesses work

Everything is learned from the dog's own logs of the last 14 days; recent days count more than old ones. "Load more" in the history does not change the guesses.

- **Pee**: the usual daytime gap between two pees (gaps of 45 min to 12 h on the same day, at most twice the age limit below, since a longer one means a pee was not logged), read at the 70th percentile so short "just in case" walks don't shorten it. Kept between 30 min and the dog's age in months + 1 h (3 h at 2 months), never above 8 h, a healthy adult's daytime maximum. Until 3 such gaps are logged: 1 hour per month of age, from 1 h to 4 h. The card's details show the longest daytime gap of the last 14 days, even above 8 h (but not above twice the age limit or 12 h: a longer gap is a pee not logged). 8 h is the top of what vets give a healthy adult (6–8 h by day); the dog's own interval, learned below it, is what differs from dog to dog.
- **Poop**: the first poop of the day is expected a learned delay after the first morning pee (the first pee after 05:00; before one is logged, the wake-up time): the usual delay on the days logged, however long, so a dog that poops once a day in the evening is expected then, not red all day. Shown as "Morning outing" from 05:00 to noon, else "First poop of the day". The next ones:
  - A dog that poops on its walks (half or more of its poops, from 5, logged within 30 min of a pee) poops on the next walk: the pee card's time, once its short gaps between poops are over (not before 1.5 h, nor before the shortest quarter of its same-day gaps less the margin; 5 h 35 while no gap is learned). A walk without a poop moves it to the walk after. A walk running late turns the pee card red; the poop card stays amber and says "due now". Once tonight's last walk is done without a poop, the card points to the morning outing.
  - Otherwise: the median gap between two poops of the same day (from 1.5 h; the night's gap is left out, it is about twice the day's), kept at 3 h or more; 6 h until 3 such gaps are logged.
  - Once the dog has done its usual number of poops for the day (the median of the last 14 days, from 3 days of logs; two poops on one walk count once), the card points to the morning outing (the next morning, also on a day the dog was up early).
  - Adult dogs usually poop 1 to 3 times a day and puppies more; what sets the time is waking up, meals and walks, not digestion speed, which differs widely between dogs.
- **After a meal**: puppies under 3.5 months always get a post-meal potty reminder. From 3.5 months they get it only if their logs show they usually go soon after eating (at least 40 % of meals, 50 % from 5 months); with fewer than 3 meals logged, the reminder stays on until 5 months. The card then also shows a "Baseline" line: the time the card would show without the meal. A pee or poop in the first 5 min after a meal is not counted as the post-meal one when the delay is learned. The reminder stays until 40 min (pee) or 45 min (poop) after its due time. A dog that peed (or pooped) in the 30 min before eating gets no pee (or poop) reminder.
- **Stool**: a Diarrhoea stool switches the poop card to hourly checks for 12 h, night included, with a steady amber badge (notes do not count). A hard stool pauses the poop card (badge calm) for 8 h or more; when the pause ends, the card points to its end. Both say when to call the vet.
- **Meals**: meals per day and the daily gram goal come from the dog's profile. Breakfast is the learned breakfast time (the wake-up time until one full day of meals is logged), but not earlier than 15 min after the first morning pee; while no morning pee is logged, not before the wake-up time. Each other meal has its own usual time, learned by its rank in the day; a remaining portion comes at least 2.5 h after the last meal.
- **Goal reached**: at 90 % of the gram goal (or, for a dog without a gram goal, once all meals are logged), the card says "Daily goal reached" and points to tomorrow's breakfast. If all meals are logged but grams are short, a "Remaining portion" reminder appears; it never turns red. Not within 2 h of bedtime (vets: the last meal at least a couple of hours before bed): then the card points to tomorrow's breakfast.
- **Suggested grams**: what is left of today's goal divided by the meals left. Once the goal is reached, the button shows no grams.
- A log dated more than one minute in the future is ignored by the guesses and by today's meal total (today's pee and poop counts still include it).

### Night mode and the 04:00 day

- Bedtime and wake-up time are learned from the last 14 days (the last log of the evening, the first log after 05:00). A log between 02:00 and 05:00 is a night potty, not the bedtime; so is, on a day the dog was under 2.5 months, the night break below and the logs after it that night (a pee or poop between 22:00 and 05:00, 3 h 40 to 4 h 30 after the pee before it; medicine, weight and meal logs do not count). Until 3 days have 2 or more logs: 22:00 and 07:00.
- Between bedtime and wake-up the cards point to the **morning outing** and never turn red (the pee card turns amber in the last 20 min), except for a pre-bed outing still on the card (below); the hourly stool checks (above) keep running. A puppy under 2.5 months also gets one pee break a night, 4 h after its last pee, when that is before 05:00 and 45 min or more before wake-up: the card shows it from the evening and keeps it as "due now" (amber) until the break is logged (a pee or a poop), 05:00 at the latest: a puppy last logged at 19:00 still needs it at 02:00. Once the break is logged, the card points to the morning outing. Only a pee after midnight counts as the break: a 22:00 walk 4 h after an 18:00 one is the last walk of the evening, so the bedtime.
- Logging something after 05:00 (or after wake-up time minus 3 h, whichever is later) ends night mode early. From then on a pee due before the wake-up keeps its usual time instead of moving to it; with no pee logged yet that day, the pee card still says "First pee of the day" at the wake-up time. Once the wake-up time has passed, a night potty (from 04:00, before night mode ended) whose next pee fell before it counts the same: "First pee of the day" at the wake-up time, not overdue since 06:10.
- A pee due before bedtime + half the usual gap stays on the card as tonight's pre-bed outing until then, but no later than bedtime + 1 h 30; a poop until bedtime + 1 h. A pee due after bedtime shows at bedtime ("Before bed"): the last walk, which vets advise right before sleep. Later than that, the card moves to the morning (to the night break, under 2.5 months). A post-meal pee reminder after bedtime follows the pee rule without the 1 h 30 limit: it can show until bedtime + half the usual gap. A missed meal stops at bedtime.
- **A day runs from 04:00 to 04:00** on the clock, clock-change nights included, everywhere in the app: a pee at 01:30 counts for the evening before, in the cards, the totals and the history.

### Health summary

Below the cards: last weigh-in, estimated current weight and adult weight range; the learned daily routine (bedtime, wake-up, meal times and portions); **To do**: every vaccine and deworming next date that no later entry renewed, overdue first, then the soonest, each with its short name, date, status and, until it is overdue, an "Add to calendar" button (an entry with no next date is not listed; the passport opens on the same list). "View full health passport" opens the passport.

The cards refresh every minute. The data reloads each time you come back to the app, and every 15 minutes while the app stays open on screen, so a tablet left on shows the others' logs.

## Logging an event

The **+** button (top bar) opens the form on Pee; the meal, weigh and medication buttons open it on their type. The form keeps what you typed until you save or cancel.

| Field | Rule |
|---|---|
| Type | Pee, Poop, Meal, Weight, Treatment |
| Place (pee, poop) | Outside (default) or Indoor accident |
| Consistency (poop) | Hard, Normal (default), Diarrhoea |
| Grams (meal) | Required and above 0: a 0 g meal is refused. Exception: a dog with **no gram goal** may save a meal with the box empty (no grams stored). Starts with the suggested grams, empty once today's goal is reached. |
| Weight | Required, 0.3 to 100 kg. The box starts empty, with "Last weigh-in: X kg on date" under it, and a warning when the value is more than double or less than half of what the dog's growth curve expects from that weigh-in (a misplaced comma; not before 4 weeks old); an edit is checked against the weigh-ins either side. |
| Treatment | Name required |
| Decimals | Comma or dot (`10,4` or `10.4`) |
| Date and time | Required, now by default. Past dates are fine (weights are often entered late); more than 5 minutes in the future is refused. |
| Notes | Optional; emptying a note in an edit deletes it |
| Logged by | Read-only line: you for a new log, the original author for an edit. The server sets it from your login; nobody can log under someone else's name. |

The form checks everything before it closes, and closes only once the log is saved. If the save fails (or the phone is offline), the form stays open with what was typed and says "Not saved, try again.", with a red message saying why.

Your logs are stored under your **badge** (Settings > Members) linked to your login. If you have none yet, your first log creates one for you.

## History

- The feed shows the last **7 days**, one collapsed card per day (04:00 to 04:00) with the meals, pees, poops and accidents of that day. "Expand all" opens them.
- "Load more" goes to 14, 30, 90, 180 days, then everything. It stays until everything is loaded, even when a step brings nothing new.
- Today's meal total is compared to today's goal. Past days show plain totals ("240 g · 3 meals"), since past goals are not stored.
- Each log can be edited (same rules as the form) or deleted. The badge colour shows who logged it.
- A one-tap log that could not be saved stays, marked "Not saved", with **Retry** (sends it again, never twice) and **Discard** instead of edit and delete. Its day opens only when you tap it (a closed day shows an amber sign); a line at the bottom of the screen counts the logs not sent, with Retry and Discard.
- **Export**: CSV or a printable report of exactly the days shown, without the logs marked "Not saved". The report prints its period ("From … to …"). The CSV has separate date and time columns and opens with accents intact in Excel and Numbers. Its date is the app's 04:00 day, so a log at 01:30 carries the previous day's date.

## Health passport

Open it from the health summary, or at `/health-passport`. Under its title, one line about the dog (name · sex · breed · age today); then **To do** (the same list as the health summary), the weight card, vaccines, dewormings and medication. Until the health records arrive it shows grey placeholders, not empty lists; the phone keeps the last ones loaded, shown at once the next time. When no load ever worked on the phone (offline or a server error), one line says the health passport is unavailable, with "Offline, data from HH:mm" at the bottom of the screen when offline; the health summary's To do says the same.

**Weight.** Every weigh-in is its own entry, nothing merged, whoever weighed the dog. "Add a weigh-in" opens the log form on Weight. Three tiles: the last weight, the pace measured over the last 28 days (reaching back to a weigh-in a week or more before the last one when needed) and the estimated adult range. The chart draws the weigh-ins against a shaded expected zone for the breed and sex (or the adult weight typed for Other / Mixed / Unknown breeds; no zone for a breed the app does not know, and no adult range or today's weight on the dashboard either until a first weigh-in), with today's estimate along the dog's own curve and a dashed projection to the adult weight. The full view runs to 12 months, to the adult age for a large breed, and is called "All" once it goes past about 13 months; "3 months" zooms on recent weeks. Tap, drag or use the arrow keys to pick a weigh-in: the card under the chart shows its weight, date, age and change since the one before, with edit and delete (the question before a delete names the weigh-in). Under it, the last 3 weigh-ins, then "Show all weigh-ins"; each one can be edited or deleted. A weigh-in more than double or less than half what both neighbours predict is marked "Check" (with only two weigh-ins, the one far off the breed's curve) and left out of the line, the estimates, the pace and the printed passport's latest weight until edited; a weigh-in before 4 weeks (a birth weight) is never checked, and when it is the last one, today's estimate is the breed's curve. The adult estimate blends the breed's standard weight (by sex), or the weight you typed, with the dog's own weigh-ins (the more weigh-ins, the more they count).

**Vaccines.** The add form starts on the last vaccine given (or CHPPi + L4), today's date and the last clinic used, and suggests the next booster from the dog's **age on the injection day** (French practice):

| Vaccine | Suggested next date |
|---|---|
| CHPPi family, dose before 16 weeks | +1 month |
| CHPPi family, dose from 16 weeks to before 6 months | the dog's 1st birthday |
| CHPPi + L4 or CHPPi without L4, dose at 6 months or later | +1 year (parainfluenza lasts a year, and L4 brings the dog in yearly anyway) |
| Parvo only, dose at 6 months or later | +1 year; +3 years from 12 months of age (the 1-year booster) |
| L4 or piroplasmosis, first dose (no earlier dose logged; a CHPPi + L4 shot counts for L4) | +4 weeks, the primary course's 2nd dose |
| L4 or piroplasmosis after an earlier dose; rabies, kennel cough, leishmaniasis | +1 year |

A name typed under "Other…" is the listed vaccine it names: "DHPPi" or "Nobivac DHPPi" without "L4" is the vaccine without L4 and never renews an L4 line; a name saying L4 ("L4R", "CHPPiL4", "Lepto" too) is never a without-L4 or parvo-only vaccine; a few letters only match the start of a word, so "Nobivac Pi" (parainfluenza) is not piroplasmosis.

**Dewormings.** The add form starts on the last product given (or Credelio Plus). Monthly products (Credelio Plus, Nexgard Spectra, Simparica Trio, Advocate, Stronghold) suggest +1 month; Bravecto +12 weeks. Each product in the list says what it is and its schedule ("Milpro • dewormer • monthly before 6 months, then every 3 months"). Advocate and Stronghold kill fleas but not ticks, so they never count as a flea and tick dose. A treatment logged with + under an antiparasitic's name says to log it in the health passport instead, which schedules its next date. A product named inside a list entry (Milprazon, Drontal Chiot, Strantel) is that entry. Age-based wormers (Milbemax, Milpro, Drontal, Panacur...) use the age **on the dose day**: every 2 weeks under 12 weeks, monthly until 6 months, then every 3 months. **Tapeworms**: puppies are dewormed against roundworms; from 6 months, a dog whose risk is unknown gets a tapeworm drug (praziquantel: Milpro, Milbemax, Drontal Chien tablets, Strantel, Dolpac) at least every 3 months (ESCCAP: "at least 4 times a year"). Credelio Plus, Nexgard Spectra, Simparica Trio, Advocate, Stronghold and the puppy Drontal have none, so once any deworming is logged, "To do" shows a "Tapeworm dewormer" line 3 months after the last praziquantel dose (at 6 months of age with none), unless that dose's own line is still open; its "Done" opens the form on that product. A praziquantel dose whose next date was emptied gets no line.

**Rules for both:**
- An entry still open shows in full. A renewed one (see Status) is one grey line, "Aug 12 · CHPPi + L4 · Nobivac DHPPi+L4 · lot B456": the latest 3, then "History (n)" shows the rest; tap a line to edit or delete it. Every entry can be edited or deleted.
- Vaccines show a short name in the app's language ("CHPPi + L4", "Rabies" / "Rage"), also for an entry saved under an older name of the same vaccine; the vaccine list and the edit form keep the full brand names, and the printed summary shows the short name with the product and lot typed from the vet's sticker.
- Dates: not after today; the next date not before the given date. Months land on the same day, capped at the end of the month (31 Jan + 1 month = 28 Feb).
- An optional weight box saves a separate weigh-in (12:00 Paris time on that date, or now if noon is still ahead).
- Editing keeps the stored next date (often set by the vet). If you change the date or the product, the form offers "Suggested: date", one tap to apply.
- Status: up to date; due soon (14 days, the due day included); overdue (from the next day); or renewed once a later dose of the same vaccine, or of a vaccine that contains it, is logged (an L4 booster also renews CHPPi + L4): it then moves to the grey history, with no status. A different vaccine given the same day never renews it. A deworming is renewed once later doses cover all it protects from (worms, fleas and ticks): a wormer and a flea and tick product given on different days each keep their own line in "To do", labelled "Dewormer" or "Flea and tick" (one word per kind of product, also on the passport tags, in the product list and the calendar), and an all-in-one stays due for worms after a flea and tick product until a wormer is given. A product typed under "Other…" is renewed only by a later dose of the same name. An entry with no next date shows a dash and no status.
- **Add to calendar** (the calendar button next to each next date in To do and on its row, also on the health summary): one all-day event on that date, named after what is due, not the brand: "Rex: dewormer due" ("Rex : vermifuge à faire"), "Rex: flea and tick treatment due" ("antipuces et antitiques"), or a vaccine's short name ("Rex: CHPPi + L4 due"); a product typed under "Other…" names it. The description gives the product given last, the date given and the clinic. On Android it opens Google Calendar's new-event page in a new tab, to save there; a link cannot set reminders, so tap "Add notification" (e.g. 1 day before at 09:00) before Save, otherwise only your default for all-day events applies, often none. Elsewhere it downloads a calendar file (.ics) with reminders at 09:00 the day before and on the day; added again, most calendars keep one event per entry and date. No button without a next date, once renewed, or once overdue (its reminders would be in the past). Not yet tried on a phone: Safari on iPhone is reported to open "Add to Calendar"; in the home-screen app, a download is reported to open a screen with no way back (close the app and reopen it), so prefer Safari, which needs its own sign-in. Elsewhere, open the downloaded file; if no calendar app takes it, import it at calendar.google.com on a computer.

**Treatments.** Every treatment log, whatever its date, with add, edit (the log form) and delete buttons.

**Export.** A one-page A4 summary for a vet, marked unofficial (print it to PDF): the dog (sex, breed, birth date and age, latest weight, its notes), To do, 6 vaccines (every open one first, then the latest renewed), the antiparasitics of the last 12 months (latest 8) and the treatments of the last 90 days (latest 8), the weight curve and the last 12 weigh-ins, older ones counted as "n earlier", every date as DD/MM/YYYY. Or a CSV of every vaccine, antiparasitic, weigh-in and treatment, with who logged each weigh-in and treatment. Both in the app's language.

## Settings

**Dogs.** Name, breed (English and French names; "Other" with a custom name), sex, birth date (required, not in the future), daily gram goal (10 to 2000 g, or tick "No gram goal" to count meals only), meals per day (1 to 6; for a new dog, set from its age: 4 under 3 months, 3 under 6 months, then 2), notes. The expected adult weight box appears only for Other, Mixed and Unknown breeds. Any family member can add or edit a dog; only the owner or the family's Admin can delete one.

**Members.** Each person has a badge (name and colour) that colours their logs. Anyone in the family can add a badge.
- Names and linked emails are unique within a family.
- Your badge is the one carrying your email; failing that, a badge without an email whose name is exactly your Google account name. It shows the "Active" chip and has no delete button.
- **This is me**: tick it on a badge without an email to link it to your login (when no badge carries your email yet).
- Only the owner (or an admin) renames a badge linked to someone else, or unlinks a badge. Only the owner or the family's Admin deletes badges: members see no delete button.
- **Invite** (owner or Admin): an email. The app adds a badge linked to it and says the invite is sent, whatever the email (Copy link and Share send the app's link). That person joins your family from their own dashboard, never without saying yes.

**Owner panel** (owner only): every account, revoked ones first. Move to another household (asks first; an Admin moved becomes a Member there), revoke (the account moves to **Revoked accounts**, where **Restore access** makes it active again in the same household and role), delete (the same cleanup as Delete my account), or invite an email into a chosen household or a new one (named there; the invitee joins it as its Admin). It lists every household by name, with its number of accounts, and renames them: a household not named yet is called after its Admin (else its first account). Only the owner sees these names. It also lists the requests sent from the privacy policy's form (`/privacy`, which shows no email address), with whether an account has the sender's email: answer each by email, then mark it answered.

## Phone install, offline and updates

- **Install**: open the site in the phone's browser and use "Add to Home Screen". It opens full screen like an app.
- **Offline**: the app still opens and shows the last data it loaded (dogs, badges, recent logs with the changes this phone saved since, vaccines and dewormings), with "Offline, data from HH:mm" (the time of that load) at the bottom of the dashboard and the passport ("Couldn't load, data from HH:mm" when the server failed instead); weigh-ins need a connection, and until they arrive the weight tile says "Data not loaded yet" rather than showing breed-curve figures. With no dog kept on the phone and no answer yet, the dashboard shows "Couldn't load your dogs" with Retry, never "Add a dog". Logging needs a connection, and there is no offline queue: a one-tap log made offline stays in the history marked "Not saved" for Retry, and a log typed in the form stays in the form. Failed changes say so in the app's language ("No connection, nothing was saved" when offline).
- **Updates**: after a new version is published, the next time the app is opened it downloads it in the background. It never reloads while you are using it: it switches to the new version (one reload) once you leave the app, so the next time you look, it is up to date. While a log is not sent or a log form is open, it waits, so the reload never loses them.
- **Languages**: English and French. A new phone gets French when it is set to French; the EN/FR button in the top bar switches, and the choice is remembered. The cards' explanations are translated too.

---

# Part 2: developers

Read [`AGENTS.md`](AGENTS.md) for the coding rules (types, Zod, React style, data-model and export rules).

## Architecture

```
Browser (React SPA, PWA)  ──/api/*──▶  Vercel functions (api/*.ts)  ──HTTP──▶  Neon Postgres (Drizzle, neon-http)
 src/App.tsx, views, hooks              every handler: verifyAuth, then
 src/utils/predictions.ts (engine)      queries scoped to auth.householdId
```

- **SPA**: three routes, `/`, `/health-passport`, `/settings` (history API). Passport, settings, sign-in and the log form are lazy chunks; the log form chunk is prefetched 2 s after the dashboard is ready.
- **Predictions run in the browser** (`src/utils/predictions.ts`), from the logs loaded on the device. The server only stores and returns rows.
- **BFF**: `GET /api/dashboard?puppyId=&days=` returns, in one Neon batch: the household's dogs and badges, the dog's logs of the last `days` (default 14, max 90, at most 300 rows), the household's health records, **every** weight and medication event of the dog (weigh-ins are weeks apart; the passport lists every medication), and the invites addressed to the signed-in email. The app calls it at boot, on every return to the foreground, and every 15 minutes while the app stays visible (never while hidden, and never while one is still running). Switching dogs loads that dog's logs from `/api/activities`; the passport and the health summary share its health records (the passport calls `/api/health-records?puppyId=` only while `/api/dashboard` fails).
- Other endpoints: `api/activities.ts`, `api/dogs.ts`, `api/health-records.ts`, `api/households.ts` (badges; with `?all=true`, the owner's list of households and their names), `api/users.ts` (accounts; `POST` stores an invite), `api/invites.ts` (the invitee joins or declines), `api/auth/session.ts`.
- `vercel.json`: `npm ci` install, SPA rewrite (except `/api/` and files), `/privacy` and `/terms` static pages, long cache on `/assets/`.
  Security headers on every route: `nosniff`, `strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, and an enforced Content-Security-Policy (the browser blocks and logs in its console anything it does not allow; scripts only from the app and Google sign-in, no inline script).
- Vercel Web Analytics and Speed Insights are on; the URLs they send are reduced to the route.

## Auth and permissions

1. The sign-in screen loads Google Identity Services and gets a Google ID token.
2. `POST /api/auth/session` verifies it with Google's tokeninfo endpoint (audience = our client id, verified email), creates the `users` row on first sign-in (owner: active, in the main household; anyone else: active, the `Admin` of a new household), and returns an **app session token** (HMAC-SHA256 JWT, 90 days). A `PENDING_APPROVAL` account (from before sign-ups were open) is made active the same way, in a new household. A revoked account gets 403 and no token, with the `code` `revoked` that picks the sign-in screen's message.
3. The client sends it as `Authorization: Bearer`. On every request, `verifyAuth` (`api/_auth.ts`) checks the signature and expiry, then **re-reads the user row** (except for the owner): a missing or non-active account gets 401 (a revoked one with the `code` `revoked`), a database error stays a 500. Household and role come from the row, not the token (the owner's household comes from the token).
4. The client renews the token 3 s after each app start. A 401 (or 401/403 on renewal) clears it and shows the sign-in screen; a 5xx keeps the session.
5. Every endpoint also accepts a Google ID token directly (same check as step 2). The app relies on it in one case: when the session exchange fails for the owner, it keeps the Google ID token as the session, which Google expires after about an hour.

- **Owner** = the SuperAdmin. The API recognises the owner by email only (`SUPER_ADMIN_EMAIL`), never by a role claim; the app, which never knows that email, shows the owner's screens when the session's role is `SuperAdmin`. Only the owner sees the Owner panel and moves accounts between households (anyone else changes household only by accepting an invite). The owner and a family's Admin delete dogs and badges.
- **Admin**: every new account, of the household its first sign-in creates (`verifyAuth`), or the invitee of the owner's invite into a new household; an Admin moved into another household (`PUT /api/users`) becomes a `Member` there. An Admin also invites into its own household (`POST /api/users`), always as a `Member`, never into another household or with another role (403); the invitee joins with `POST /api/invites`. An Admin deletes and restores its household's dogs and deletes its badges, never another household's. The API also lets an Admin give the `Member` role to, or remove, accounts of its household (the app has no screen for that), but never change an account's status: revoke and restore are the owner's (403).
- Every other active account (role `Member`) logs, edits and deletes logs and health records, and adds or edits dogs and badges in its household, within the badge rules of `api/households.ts`.
- `loggedBy` is never taken from the request: `POST /api/activities` resolves it from the account's linked badge (`findLinkedCaretaker`), creating the badge on the first log; `PUT` never changes it.

## Data model

`src/db/schema.ts`; every table but `households` carries `household_id`; there are **no foreign keys**.

| Table | Holds |
|---|---|
| `users` | Google accounts: email (unique), name, role, status (`ACTIVE` / `REVOKED`; `PENDING_APPROVAL` from before sign-ups were open becomes `ACTIVE` at its next sign-in), household |
| `households` | names the owner gave household ids (a row is created on the first name; `family_pack_id` = `id`) |
| `puppies` | dog profile: breed, birth date, sex, daily gram goal (0 = no gram goal), meals per day, expected adult weight (custom breeds); `deleted_at` is set on a deleted dog, which every read skips |
| `caretakers` | badges: name, colour, optional linked email |
| `invites` | invites waiting for an answer: email (lower case), household, role (`Member`, or `Admin` of a new household), inviter's name, date; one per email and household |
| `activities` | one row per log: `type` (pee, poop, food, weight, medication; the API also accepts `walk`, which the app never sends), timestamp (timestamptz), `logged_by` (badge name), potty place, stool, grams, weight, medication name, notes |
| `health_records` | vaccinations and dewormings: name/product, date, next date, clinic, batch. `weight_at_time` is a legacy column the app neither reads nor writes (`migrations/0002` empties the weights a weight event holds): weigh-ins are `activities` rows of type `weight`. |

APIs return timestamps as ISO strings. Inputs are validated with Zod (`src/utils/schemas.ts`). Schema changes go in `src/db/schema.ts` with a hand-written SQL file in `migrations/`, run by hand on the preview branch then on production (`migrations/README.md`), and must carry existing production data over.

**Limits.** Zod caps each row's size; `HOUSEHOLD_LIMITS` (`src/utils/schemas.ts`) caps how many rows a household adds: 50 logs per dog created in 24 hours (a resend of a stored log id still succeeds; a puppy peeing, pooping and eating 10 times a day is 30; the owner's dog logged at most 25 in 24 hours by 2026-11-24), 10 dogs (deleted ones count), 1000 health records, 30 badges and 10 pending invites (under 90 days old; the owner's are not capped). At a limit the API answers 429 `{ code: 'limitReached' }` and writes nothing, and the app says "Limit reached for your household". The owner's account list (`GET /api/users`) loads at most 500 accounts (the owner's own, then revoked ones, then the newest) and their total. Per IP, a Vercel Firewall rule ("API rate limit", set in Vercel, not in code) answers 429 past 120 requests to `/api/` in 60 s (fixed window).

## Caching and freshness

| Layer | Rule |
|---|---|
| API responses | `Cache-Control: no-store` on every response (`setCorsHeaders`) |
| Service worker | precaches the app shell; `/api/*` is network-only |
| Client GET cache | 60 s in memory; cleared on every write and on each return to the app |
| In-flight dedupe | identical GETs started less than 2 s apart share one request, so the visibility/focus/pageshow burst of one return makes one `/api/dashboard` call |
| localStorage | dogs, badges, active dog, the active dog's recent logs (≤ 300), the household's health records, session and language: paints the first frame before the network answers |
| Writes | logs, badges and dog edits are optimistic, rolled back with a toast on failure; a one-tap log is kept instead, marked not saved, and Retry (on the row or in its toast) resends it under its `act-<uuid>` id (POST is idempotent on it); the log form keeps one id while open, so Save again after a lost answer stores it once. Toasts come from `errorKey` (`src/services/api.ts`): no answer is `offline`, the three badge refusals of `api/households.ts` send a `code` with their own message, anything else is `errorGeneric` ("Not saved, try again." for a kept log, which is not reverted). A dashboard answer that may predate a pending write only adds rows. |

## Local setup

Requirements: Node 24 (as CI), npm.

```bash
npm ci
cp .env.example .env.local   # then fill in the values below
npm test
```

| Variable | Used by | Purpose |
|---|---|---|
| `POSTGRES_URL` or `DATABASE_URL` | API, `db:inspect` (`DATABASE_URL`) | Postgres connection |
| `PREVIEW_POSTGRES_URL` | API, only when `VERCEL_ENV=preview` | the preview database |
| `SESSION_SECRET` or `AUTH_SECRET` | API | session signing key: a random value (e.g. `openssl rand -base64 32`), Sensitive, Production only (Preview and Development, if set, get other values). Without it, the key is derived from `POSTGRES_URL`. With it, a token signed with the derived key still works, and its renewal at the next app start is signed with `SESSION_SECRET`. That fallback goes 90 days after the secret went live (2027-01-20 if live by 2026-10-21); until then keep the production `POSTGRES_URL` value byte-identical (no password rotation, no variable re-created with another value), or devices not opened since are signed out. Never remove or change the secret, and never roll production back to a deployment built without it: every session renewed since would be refused. Keep a copy: Vercel cannot show a Sensitive value again. |
| `VITE_GOOGLE_CLIENT_ID` (or `GOOGLE_CLIENT_ID` on the server) | sign-in screen, API | Google OAuth client id |
| `SUPER_ADMIN_EMAIL` | API | the owner's email (Vercel production and preview). Required: without it no one is the owner. Not in the code and never sent to the browser; the tests use `owner@example.com` (`vite.config.ts`). |

`npm run dev` serves the front end with Vite and proxies `/api` to `http://localhost:3000`, where the functions must run (for example with the Vercel CLI, `vercel dev`). **Never point a local run at the production database**: create a Neon branch and use its URL, and check the database URL the functions actually get (a `vercel dev` run can also pull the project's Development variables). Google sign-in only works on origins registered in the OAuth client.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server (API proxied to port 3000) |
| `npm run build` | `tsc -b` type check, then `vite build` (with the service worker) |
| `npm test` | Vitest, with `TZ=Europe/Paris` pinned: the engine's expectations are in Paris time |
| `npm run lint` | oxlint |
| `npm run preview` | serve the built app |
| `npm run db:inspect` | read-only report on the database in `DATABASE_URL`: table counts, dogs, a live prediction diagnostic, recent logs |

## Testing

- **Golden snapshot** (`src/utils/__tests__/predictions_golden.test.ts`): replays fixed scenarios on a grid of Paris times and snapshots everything `calculatePredictions` returns. Any engine change shows up as a diff: review and explain every moved line, then update with `TZ=Europe/Paris npx vitest run src/utils/__tests__/predictions_golden.test.ts -u`. A pure refactor leaves it unchanged.
- **Pure functions**: predictions, dates, health rules, weight, exports, schemas, form validation; date-dependent tests freeze the clock (`vi.setSystemTime`).
- **API handlers**: run against a mocked Neon/Drizzle, no network.
- **Components and hooks**: rendered in jsdom (`// @vitest-environment jsdom`) with `react-dom`, no Testing Library.
- Rule: every test exercises real code; no assertion against a local copy of production logic.

## CI/CD

- **CI** (`.github/workflows/ci.yml`): on pushes to `main` and `feature/**`, pull requests to `main`, every Monday 06:00 UTC, and on demand. Node 24: `npm ci`, lint, build, test. The job id `ci` is the required check on `main`. When it fails on a Dependabot PR, a comment pings the owner.
- **Dependabot** (`.github/dependabot.yml`): weekly (Monday) for npm and GitHub Actions. HeroUI and its React Aria peers always move in one PR; other minor and patch updates are grouped; `@types/node` majors are ignored (it follows the Node 24 runtime).
- **Auto-merge** (`.github/workflows/dependabot-automerge.yml`): turns on GitHub's native auto-merge (squash), so a Dependabot PR merges only once `ci` is green. The repository variable `AUTOMERGE_MANUAL` lists package patterns that are never auto-merged (a group stays manual if one package matches); when it is set, every other update auto-merges, majors included; when it is unset, only minor and patch do.
- **Vercel** builds every branch but Dependabot's (`git.deploymentEnabled` in `vercel.json`: no build for an unreviewed dependency, and it saves the Hobby plan's 100 deployments a day): `main` goes to production, other branches get a preview deployment.
- **Preview database**: a preview deployment reads `PREVIEW_POSTGRES_URL` (a Neon `preview` branch copied from production), so tests on a preview can save without touching production data.
- **Demo seed** (`scripts/preview-seed.sql`): first anonymises the copy of production (every name, email and free text but the owner's own account and badge), then adds demo families, members, dogs, 30 days of logs and health passports, relative to the run time, plus a demo dog in the owner's household and an invite into it for an email with no account. Run it in the Neon SQL editor on the `preview` branch (or `psql "$PREVIEW_POSTGRES_URL" -f scripts/preview-seed.sql`) at the start of a test session. It refuses to write on any other branch, and it can be re-run: it first deletes its own `seed-` rows. After a "reset from parent" of the preview branch, which copies production's real data, run it right away.

## Known limitations

- **No offline queue**: logs need a connection. A one-tap log that fails stays marked "Not saved" until Retry or Discard, but only while the app stays open: closing it loses the log.
- **The day boundary is fixed at 04:00** (not learned). A dog with an unusual night (e.g. awake at night) gets odd "morning" guesses.
- **Past goals are not stored**: past days in the history show totals only.
- **Deleting a dog hides it**, for everyone: its profile, logs and health records stay in the database, and only the deletion of the household's last account deletes them for good. The owner and the family's Admin see it under **Deleted dogs** (Settings > Dogs) and **Restore** brings it back with everything. A deleted dog takes no new log or health record.
- **CSV exports are comma-separated**: Excel set to French may put every column in column A.
- **One owner per installation**: only the owner's account moves accounts between households and revokes them (a family's Admin only invites; the invitee joins with their own yes).
