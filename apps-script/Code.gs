/**
 * The Gym 518 dashboard: pulls ad spend, Stripe and Mailchimp totals into the
 * "Auto Stats" tab of the Campaign Lead Tracker. The "Dashboard Feed" tab reads
 * that tab, and the dashboard page reads "Dashboard Feed".
 *
 * Keys are NOT in this file. Add them in Apps Script > Project Settings >
 * Script Properties (leave a source out and it is skipped):
 *   STRIPE_KEY          Stripe restricted key, read-only: Subscriptions, Charges, Events
 *   META_TOKEN          Meta system user token with ads_read
 *   META_AD_ACCOUNT     ad account number, digits only (no "act_")
 *   MAILCHIMP_KEY       Mailchimp API key (ends in -us12)
 *   MAILCHIMP_LIST_ID   604b7c17a4
 *   MINDBODY_API_KEY    from the Mindbody developer portal (live access)
 *   MINDBODY_SITE_ID    The Gym's Mindbody site ID
 *
 * Run setup() once to add the hourly trigger.
 */

var META_API_VERSION = 'v26.0';

// Meta campaign names are matched to dashboard campaigns by these words
// (case doesn't matter). Names must match column A of the Summary tab.
var CAMPAIGN_KEYWORDS = {
  '60+ Strength': ['60+', '60 plus', 'sixty'],
  'Healthcare $110': ['healthcare', 'health care', 'nurse'],
  'Unlimited $150': ['unlimited'],
  'Team Training': ['team']
};

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshStats') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshStats').timeBased().everyHours(1).create();
  refreshStats();
}

function refreshStats() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var rows = [];
  var monthStart = startOfMonth_();

  [
    ['meta', function () { return metaRows_(props); }, props.META_TOKEN && props.META_AD_ACCOUNT],
    ['stripe', function () { return stripeRows_(props, monthStart); }, props.STRIPE_KEY],
    ['email', function () { return mailchimpRows_(props); }, props.MAILCHIMP_KEY && props.MAILCHIMP_LIST_ID],
    ['mindbody', function () { return mindbodyRows_(props, monthStart); }, props.MINDBODY_API_KEY && props.MINDBODY_SITE_ID]
  ].forEach(function (src) {
    if (!src[2]) return;
    try { rows = rows.concat(src[1]()); }
    catch (e) { rows.push(['error', src[0], String(e.message || e).slice(0, 200)]); }
  });

  rows.push(['script', 'updated', Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm')]);

  var sheet = SpreadsheetApp.getActive().getSheetByName('Auto Stats');
  sheet.getRange('A2:C').clearContent();
  sheet.getRange(2, 1, rows.length, 3).setValues(rows);
}

// ---------- Meta ads: spend this month by campaign ----------
function metaRows_(p) {
  var url = 'https://graph.facebook.com/' + META_API_VERSION + '/act_' + p.META_AD_ACCOUNT +
    '/insights?level=campaign&date_preset=this_month&fields=campaign_name,spend&limit=200' +
    '&access_token=' + encodeURIComponent(p.META_TOKEN);
  var totals = {}, all = 0;
  while (url) {
    var res = fetchJson_(url, {});
    (res.data || []).forEach(function (r) {
      var spend = parseFloat(r.spend) || 0;
      all += spend;
      var name = matchCampaign_(r.campaign_name || '');
      if (name) totals[name] = (totals[name] || 0) + spend;
    });
    url = res.paging && res.paging.next;
  }
  var out = Object.keys(totals).map(function (k) { return ['spend', k, round2_(totals[k])]; });
  out.push(['spend_total', 'all', round2_(all)]);
  return out;
}

function matchCampaign_(metaName) {
  var n = metaName.toLowerCase();
  for (var name in CAMPAIGN_KEYWORDS) {
    if (CAMPAIGN_KEYWORDS[name].some(function (w) { return n.indexOf(w) > -1; })) return name;
  }
  return null;
}

// ---------- Stripe: members, recurring, money in, cancels ----------
function stripeRows_(p, monthStart) {
  var auth = { Authorization: 'Bearer ' + p.STRIPE_KEY };
  var since = Math.floor(monthStart.getTime() / 1000);

  var active = stripeList_('subscriptions?status=active', auth);
  var mrr = 0;
  active.forEach(function (s) {
    (s.items && s.items.data || []).forEach(function (it) {
      var price = it.price || {}, rec = price.recurring || {};
      var perMonth = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[rec.interval] || 0;
      mrr += (price.unit_amount || 0) * (it.quantity || 1) * perMonth / (rec.interval_count || 1);
    });
  });
  var activeCustomers = {};
  active.forEach(function (s) { activeCustomers[s.customer] = true; });

  var charges = stripeList_('charges?created[gte]=' + since, auth);
  var revenue = charges.reduce(function (a, c) {
    return a + (c.paid && c.status === 'succeeded' ? c.amount - (c.amount_refunded || 0) : 0);
  }, 0);

  var newSubs = stripeList_('subscriptions?status=all&created[gte]=' + since, auth)
    .filter(function (s) { return s.status !== 'incomplete' && s.status !== 'incomplete_expired'; }).length;

  var cancels = stripeList_('events?type=customer.subscription.deleted&created[gte]=' + since, auth).length;

  return [
    ['stripe', 'active_members', Object.keys(activeCustomers).length],
    ['stripe', 'mrr', round2_(mrr / 100)],
    ['stripe', 'revenue_month', round2_(revenue / 100)],
    ['stripe', 'new_members_month', newSubs],
    ['stripe', 'canceled_month', cancels]
  ];
}

function stripeList_(path, headers) {
  var out = [], after = null;
  for (var page = 0; page < 50; page++) {
    var url = 'https://api.stripe.com/v1/' + path + (path.indexOf('?') > -1 ? '&' : '?') + 'limit=100' +
      (after ? '&starting_after=' + after : '');
    var res = fetchJson_(url, headers);
    out = out.concat(res.data || []);
    if (!res.has_more || !res.data.length) break;
    after = res.data[res.data.length - 1].id;
  }
  return out;
}

// ---------- Mailchimp: list size, last newsletter ----------
function mailchimpRows_(p) {
  var dc = p.MAILCHIMP_KEY.split('-')[1];
  var base = 'https://' + dc + '.api.mailchimp.com/3.0/';
  var auth = { Authorization: 'Basic ' + Utilities.base64Encode('dashboard:' + p.MAILCHIMP_KEY) };
  var list = fetchJson_(base + 'lists/' + p.MAILCHIMP_LIST_ID + '?fields=stats.member_count', auth);
  var camps = fetchJson_(base + 'campaigns?status=sent&list_id=' + p.MAILCHIMP_LIST_ID +
    '&sort_field=send_time&sort_dir=DESC&count=1&fields=campaigns.settings.subject_line,campaigns.report_summary', auth);
  var out = [['email', 'audience', list.stats ? list.stats.member_count : '']];
  var c = camps.campaigns && camps.campaigns[0];
  if (c) {
    out.push(['email', 'last_subject', c.settings.subject_line || '']);
    if (c.report_summary) {
      out.push(['email', 'last_open_rate', c.report_summary.open_rate]);
      out.push(['email', 'last_click_rate', c.report_summary.click_rate]);
    }
  }
  return out;
}

// ---------- Mindbody: money in this month, minus Stripe-synced sales ----------
// Mindbody bills API calls, so this only calls out every MINDBODY_EVERY_HOURS
// and reuses the last numbers in between.
var MINDBODY_EVERY_HOURS = 3;

function mindbodyRows_(p, monthStart) {
  var cache = CacheService.getScriptCache();
  var cached = cache.get('mindbodyRows');
  if (cached) return JSON.parse(cached);

  var headers = { 'Api-Key': p.MINDBODY_API_KEY, 'SiteId': String(p.MINDBODY_SITE_ID) };
  var tz = Session.getScriptTimeZone();
  var start = Utilities.formatDate(monthStart, tz, "yyyy-MM-dd'T'00:00:00");
  var end = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'23:59:59");
  var total = 0, sales = 0;
  for (var offset = 0, page = 0; page < 50; page++) {
    var url = 'https://api.mindbodyonline.com/public/v6/sale/sales?request.startSaleDateTime=' + start +
      '&request.endSaleDateTime=' + end + '&request.limit=200&request.offset=' + offset;
    var res = fetchJson_(url, headers);
    var list = res.Sales || [];
    list.forEach(function (sale) {
      var counted = false;
      (sale.Payments || []).forEach(function (pay) {
        // Stripe payments are copied into Mindbody by APIANT under a custom
        // payment method named "Stripe". Stripe already counts them, so skip.
        var kind = [pay.Type, pay.Method, pay.Notes].join(' ');
        if (/stripe/i.test(kind)) return;
        total += Number(pay.Amount) || 0;
        counted = true;
      });
      if (counted) sales++;
    });
    var pg = res.PaginationResponse || {};
    offset += list.length;
    if (!list.length || offset >= (pg.TotalResults || 0)) break;
  }
  var rows = [
    ['mindbody', 'revenue_month', round2_(total)],
    ['mindbody', 'sales_month', sales]
  ];
  cache.put('mindbodyRows', JSON.stringify(rows), MINDBODY_EVERY_HOURS * 3600);
  return rows;
}

// ---------- helpers ----------
function fetchJson_(url, headers) {
  var res = UrlFetchApp.fetch(url, { headers: headers, muteHttpExceptions: true });
  var code = res.getResponseCode();
  if (code >= 300) throw new Error('HTTP ' + code + ' from ' + url.split('?')[0]);
  return JSON.parse(res.getContentText());
}

function startOfMonth_() {
  var tz = Session.getScriptTimeZone();
  var ym = Utilities.formatDate(new Date(), tz, 'yyyy-MM');
  return Utilities.parseDate(ym + '-01 00:00:00', tz, 'yyyy-MM-dd HH:mm:ss');
}

function round2_(n) { return Math.round(n * 100) / 100; }
