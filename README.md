# The Gym 518 dashboard

One phone-friendly page for Ryan: leads, which campaign they came from, paid signups, money in, ad spend and cost per signup, online members, cancels, failed cards, newest signups and the email list.

## How it works

```
Website forms + Stripe ──Zapier──> Lead Tracker sheet (Form Log, Stripe Log)
Meta Ads, Stripe, Mindbody, Mailchimp ──Apps Script, hourly──> "Auto Stats" tab
"Dashboard Feed" tab (totals only, no emails or phones) ──published CSV──> index.html
```

- `index.html` is the whole page. No build step. It reads the CSV link in `config.js`. With no link it shows SAMPLE numbers and a pink banner.
- `apps-script/` is pasted into the Lead Tracker sheet (Extensions > Apps Script). It fills the "Auto Stats" tab.
- No keys or passwords live in this repo. API keys go in the Apps Script's Script Properties only.

## Setup (once)

1. **Script.** In the Lead Tracker sheet: Extensions > Apps Script. Paste `apps-script/Code.gs` into Code.gs. Project Settings: tick "Show appsscript.json", paste `apps-script/appsscript.json`. Add Script Properties:
   - `STRIPE_KEY`: Stripe > Developers > API keys > Create restricted key. Read on Subscriptions, Charges, Events. Nothing else.
   - `META_TOKEN` + `META_AD_ACCOUNT`: Business Settings > System users > generate token with `ads_read`. Account number without `act_`.
   - `MAILCHIMP_KEY` + `MAILCHIMP_LIST_ID` (`604b7c17a4`).
   - `MINDBODY_API_KEY` + `MINDBODY_SITE_ID`: Mindbody developer account (developers.mindbodyonline.com) > request Live Access > request an activation code for The Gym's site. Ryan (owner login) opens the activation link once. Calls are billed by Mindbody past a free monthly amount, so the script only calls every 3 hours.
   Then run `setup` once and approve. It adds an hourly refresh.
2. **Publish the feed.** File > Share > Publish to web > pick **Dashboard Feed** only (not "Entire document") > CSV > Publish. Paste the link into `config.js` as `FEED_CSV_URL`.
3. **Host the page.** Any static host works (GitHub Pages, Netlify, Cloudflare Pages). On Ryan's phone: open the link > Share > Add to Home Screen.

## Naming rule for Meta campaigns

Ad spend is matched to a campaign by words in the Meta campaign name (see `CAMPAIGN_KEYWORDS` in `Code.gs`): "60+", "Healthcare", "Unlimited", "Team". Spend on anything else still counts in the total.

## Adding a campaign

Add a row on the Summary tab (and its tab), copy the last `campaign` row on Dashboard Feed down one, and add its keywords in `Code.gs`. The page picks it up by itself.

## Notes

- "Online members" and "Online monthly" are Stripe only. Members who pay in Mindbody are not counted yet.
- "Total money in" = Mindbody sales this month + Stripe charges this month (minus refunds). Mindbody payments with a "Stripe" payment method are skipped, because APIANT copies Stripe sales into Mindbody and they would count twice. Gift cards sold in Mindbody count when sold.
