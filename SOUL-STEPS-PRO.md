# Sakred Artha Pro: switch-on steps (prepared 2026-11-16)

Pro = a Google Play subscription, sold only inside the Android app.
- `artha_pro_monthly` at ₹49/month
- `artha_pro_yearly` at ₹399/year
- Pro+ stays "coming soon" at ₹149/month.

Nothing is live yet:
- This branch (`claude/money-artha-1116`) is committed locally only. Pushing is blocked on this copy.
- The app build with billing isn't made or uploaded.
- No Play products exist yet.

## What changed
- `billing.js`: Google Play Billing (Digital Goods API) for the two plans. Prices come from Play.
- `index.html`:
  - The plan picker sells inside the Play app.
  - A browser shows a Google Play link; an older app build shows "update the app".
  - Pro follows the subscription and is re-checked on every launch, so it lapses when the subscription ends.
  - "Restore my purchase" and "Manage or cancel in Google Play" are added.
  - Limit messages now use the real numbers (Free 3/3/1, Pro 10/10/5).
  - The "7-day free trial" wording is gone.
- **Comp codes:** the four old codes were in this public repo, so they are retired (anyone already activated keeps Pro). Six new codes are in `COMP-CODES.local.txt` (git-ignored); only their hashes are in the code.
- `pro.html`:
  - Shows the prices and a Google Play button.
  - "Razorpay Secured", "Launching Soon" and the waitlist button are gone. That waitlist only saved emails in the visitor's own browser, so none ever reached you.
  - Non-English lines that changed fall back to English until translated.
- `privacy.html`: one row for Google Play Billing.
- `sw.js`: cache `artha-v11`, and it never caches a redirected page.
- `tests/billing.test.cjs`: run with `node tests/billing.test.cjs`.
- `C:\sakred-os\projects\sidestack-twa\twa-manifest.json`: `playBilling.enabled = true`, version 10.3 (19).

## Your steps, in order
1. **Play Console → Sakred Artha → Monetize → Subscriptions.** Create:
   - `artha_pro_monthly`: base plan monthly, auto-renewing, India ₹49 (let Play set other countries).
   - `artha_pro_yearly`: base plan yearly, auto-renewing, India ₹399.
   - Activate both.
2. **AI Worker (`artha-ai`).**
   - The app sends `tier_token` = `ar_pro_play_monthly` / `ar_pro_play_yearly` for Play Pro and `ar_pro_<CODE>` for comp codes.
   - Make the Worker give these Pro limits (10 a day); its source isn't in this repo, so check what it accepts today.
   - Later, verify the Play purchase token on the server so the limit can't be faked.
3. **Build the app.** In `C:\sakred-os\projects\sidestack-twa`:
   ```
   bubblewrap update --skipVersionUpgrade
   bubblewrap build
   ```
   Then upload the new `.aab` (10.3, code 19) to **Internal testing**.
4. **Publish the web app.** From `C:\sakred-os\projects\artha-web`:
   ```
   git remote set-url --push origin https://github.com/sakredfire/Artha.git
   git checkout main
   git merge claude/money-artha-1116
   git push
   ```
   GitHub Pages serves app.sakredfire.ca from `main`. Do this at the same time as step 3's release so the app and the web page match.
5. **Test as a licence tester** (follow the Play internal-test checklist):
   - Buy monthly and check Pro shows in More.
   - Cancel in Play. After it expires, reopen the app and check it is back on Free.
   - Try "Restore my purchase".
6. **Promote** the build to production.

## Open questions (yours)
- **Domain:** Artha lives on `app.sakredfire.ca` and in the `sakredfire` GitHub account, which belongs to the Sakred Fire side. Decide its home before sakredfire.ca moves to Sakred Fire Inc. The Play package `com.sakredfire.sidestack` can't change, but its web address can.
- **Finance data rule:** Stacks AI sends a short income summary (totals, top clients) to Anthropic, per the privacy page. That breaks the "finance data never enters a cloud prompt" rule. Keep it, or strip the summary?
- **Translations:** hi/ta/te/mr/kn translations are needed for the changed `pro.html` lines.
