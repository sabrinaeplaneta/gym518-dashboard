# The Gym 518 dashboard

One phone-friendly page for Ryan: leads, which campaign they came from, paid signups, money in, ad spend and cost per signup, online members, cancels, failed cards, newest signups and the email list.

## How it works

```
Website forms + Stripe ──Zapier──> Lead Tracker sheet (Form Log, Stripe Log)
Meta Ads, Mindbody, Mailchimp ──Apps Script, hourly──> "Auto Stats" tab
"Dashboard Feed" tab (totals only, no emails or phones) ──published CSV──> index.html
```

- `index.html` is the whole page. No build step. It reads the CSV link in `config.js`. With no link it shows SAMPLE numbers and a pink banner.
- `apps-script/` is pasted into the Lead Tracker sheet (Extensions > Apps Script). It fills the "Auto Stats" tab.
- No keys or passwords live in this repo. API keys go in the Apps Script's Script Properties only.

## Setup (once)

1. **Script.** In the Lead Tracker sheet: Extensions > Apps Script. Paste `apps-script/Code.gs` into Code.gs. Project Settings: tick "Show appsscript.json", paste `apps-script/appsscript.json`. Add Script Properties:
   - `META_TOKEN` + `META_AD_ACCOUNT`: Business Settings > System users > generate token with `ads_read`. Account number without `act_`.
   - `MAILCHIMP_KEY` + `MAILCHIMP_LIST_ID` (`604b7c17a4`).
   - `MINDBODY_API_KEY` + `MINDBODY_SITE_ID`: Mindbody developer account (developers.mindbodyonline.com) > request Live Access > request an activation code for The Gym's site. Ryan (owner login) opens the activation link once. Calls are billed by Mindbody past a free monthly amount, so sales are pulled every 3 hours and members once a day. Only if Mindbody refuses client reads, also add `MINDBODY_USERNAME` + `MINDBODY_PASSWORD` for a staff login.
   Then run `setup` once and approve. It adds an hourly refresh.
2. **Publish the feed.** File > Share > Publish to web > pick **Dashboard Feed** only (not "Entire document") > CSV > Publish. Paste the link into `config.js` as `FEED_CSV_URL`.
3. **Host the page.** Any static host works (GitHub Pages, Netlify, Cloudflare Pages). On Ryan's phone: open the link > Share > Add to Home Screen.

## Naming rule for Meta campaigns

Ad spend is matched to a campaign by words in the Meta campaign name (see `CAMPAIGN_KEYWORDS` in `Code.gs`): "60+", "Healthcare", "Unlimited", "Team". Spend on anything else still counts in the total.

## Adding a campaign

Add a row on the Summary tab (and its tab), copy the last `campaign` row on Dashboard Feed down one, and add its keywords in `Code.gs`. The page picks it up by itself.

## Notes

- Mindbody is the full record. APIANT copies every Stripe sale into it, so "Total money in" and "Active members" come only from Mindbody, with nothing added from Stripe.
- "Active members" = Mindbody clients whose status is Active. Check it once against Mindbody's own active member report after setup.
- "Canceled" and "Card failed" come from the Stripe Log (online signups). Mindbody autopay declines stay in Mindbody's own reports.
- If the APIANT sync stops (free plan has a one-time cap on Mindbody calls), Stripe sales stop reaching Mindbody and the totals run low.
