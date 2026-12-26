# TURF-082: the scheduled demo reset answers 405

Slice: demo integrity (follows TURF-036, TURF-080)
Status: review
Size: S

## Why

Vercel Cron sends GET and the reset route exported only POST, so the scheduled run never reset
anything. The seed is dated from the day it runs, so a visitor to the public demo found an empty
board and an empty crew route. Runs made by hand with POST worked, which hid it.

## Acceptance criteria

- [x] GET with the shared secret runs the same reset as POST
- [x] GET without the secret, or with a wrong one, answers 404 and never reaches the database
- [ ] Deployed, and checked the morning after a 09:00 UTC run: the board has stops dated that day
