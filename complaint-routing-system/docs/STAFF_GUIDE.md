# Staff guide: reviewing complaints

For office staff (department admins) who review complaints.

## What this system does

Residents submit complaints without an account. A model trained on public
NYC 311 service-request data suggests a category and an office for each one.
Every complaint is then reviewed by a person at the office it was routed to,
who approves it, forwards it or rejects it. Nothing is dispatched
automatically: the suggestion only decides which office sees the complaint
first.

## Signing in

Choose **Sign in**. Accounts are created and reset by the super administrator.

- Your account menu is the button with your name at the top right. It shows
  your username, your role (**Department admin**) and your office, and holds
  **Change password** and **Sign out**.
- Change the password you were given at your first sign-in. A password has 12
  to 128 characters and must not equal the username.
- Five failed sign-ins within 15 minutes block the username; the block lifts
  by itself within 15 minutes.
- A session lasts up to 8 hours and ends when you close the tab.
- Forgot your password? Ask the super administrator to reset it. Your office
  has one account, so while it is locked nobody can decide your office's
  complaints.
- Every decision records the account, not the person: do not share the
  password.

## Your queue

After signing in you land on **Review**, your office queue, with two tabs:

- **Awaiting decision**: the complaints with your office now, newest first,
  whether the model routed them to you or another office forwarded them.
- **Rejected**: the complaints your office rejected as not valid.

Each row shows the start of the complaint, its submission time, reference and
location, the suggested category and confidence, the office it is with, and a
status such as **Awaiting decision**, **Forwarded here**, **Needs manual
review** or **No prediction yet**. The search box finds complaints by reference
or words; only the newest 100 are listed.

The **Needs Manual Review** office also receives complaints the model was
unsure about (confidence below 0.65), could not classify, or has not
classified yet, and forwards each one to the right office or rejects it.

## Reviewing one complaint

Open a row to see:

- **Complaint**: the text exactly as typed, the reference, the submission time
  and the channel.
- **Location**: a map, the approximate address the resident confirmed (not
  verified), the coordinates, and for a GPS position its accuracy.
- **Model suggestion (not yet routed)**: the suggested category, the
  calibrated confidence, the suggested office, and either "Needs manual
  review" with the reason or a confident suggestion at or above the 0.65
  threshold.

Under **Your decision**, choose one:

- **Approve: it is for** your office. Pick the **Category** from your office's
  own categories; the list starts at the suggestion when that category is
  yours. If the suggestion belongs to another office, the hint says so: forward
  the complaint there if that is right.
- **Forward to another office**. Pick the **Office to send it to**, and add a
  note if you wish. The complaint moves to that office's queue, marked
  "Forwarded here", and that office chooses the category.
- **Reject: not a valid complaint (false, a joke, spam)**. A reason is
  required. The complaint is kept under Rejected, never deleted and never used
  as training data.

A confirmation window repeats your choice and its result before anything is
saved. Notes and reasons can be up to 1,000 characters.

**A saved decision cannot be edited or deleted.** If you open a complaint your
office has already decided, a warning says how many decisions it has and what
the current outcome is. Saving again adds a new decision: the earlier ones stay
unchanged in the **Reviews** list, and the newest becomes the current outcome.

If a complaint was forwarded elsewhere, the screen names the office it is with
now; only that office can decide it. If a complaint has no stored prediction,
use **Retry classification**; if the classification service is unavailable,
the complaint stays saved, so try again later.

## History and Dashboard

**History** lists the complaints your office has decided (up to the 500 most
recent), with the model's suggestion beside the final decision. You can search
it and filter it by decision.

**Dashboard** shows figures for the complaints with your office now: how many
await a decision or are decided, approvals and rejections, the override rate
(how often the office changed the suggested category or office), counts per
category, and the model versions seen.

The model was replaced on 2 December 2026, so figures covering complaints
from before and after that date mix two model versions. **Model versions
seen** shows which.

## Things to know

- **The suggestion is only a suggestion.** Your office makes the decision.
- **High confidence can still be wrong.** In the December 2026 test,
  suggestions with a confidence of 90% or more were right 84.2% of the time.
  Graffiti complaints are a known weak spot.
- **Blind labelling.** The super administrator may assign a complaint to a
  sample whose labels must stay independent of the model. It then shows
  **Blind labelling** and its suggestion is hidden. Choose **Approve: choose
  the category yourself**, then **Save label**; or forward or reject it as
  usual (a forward keeps it blind). After saving, the screen says whether your
  label matched the model's suggestion.
- **No personal details in notes.** Notes and reasons are kept permanently and
  cannot be changed, so leave out names, phone numbers and other personal
  information.
