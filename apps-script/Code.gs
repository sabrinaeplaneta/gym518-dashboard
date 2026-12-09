/**
 * The Gym 518 dashboard: pulls Meta ad spend, Mindbody and Mailchimp totals into the
 * "Auto Stats" tab of the Campaign Lead Tracker. The "Dashboard Feed" tab reads
 * that tab, and the dashboard page reads "Dashboard Feed".
 *
 * Keys are NOT in this file. Add them in Apps Script > Project Settings >
 * Script Properties (leave a source out and it is skipped):
 *   META_TOKEN          Meta system user token with ads_read
 *   META_AD_ACCOUNT     ad account number, digits only (no "act_")
 *   MAILCHIMP_KEY       Mailchimp API key (ends in -us12)
 *   MAILCHIMP_LIST_ID   604b7c17a4
 *   MINDBODY_API_KEY    from the Mindbody developer portal (live access)
 *   MINDBODY_SITE_ID    The Gym's Mindbody site ID
 *   MINDBODY_USERNAME   optional: a staff login, only if Mindbody refuses client reads without one
 *   MINDBODY_PASSWORD   optional: that staff login's password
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

// ---------- Mindbody: all money in, active members ----------
// Mindbody bills API calls, so sales are fetched every 3 hours and members
// once a day. The last numbers are reused in between.
var MINDBODY_SALES_EVERY_HOURS = 3;
var MINDBODY_MEMBERS_EVERY_HOURS = 24;
var MB = 'https://api.mindbodyonline.com/public/v6/';

function mindbodyRows_(p, monthStart) {
  var headers = { 'Api-Key': p.MINDBODY_API_KEY, 'SiteId': String(p.MINDBODY_SITE_ID) };
  if (p.MINDBODY_USERNAME && p.MINDBODY_PASSWORD) headers.Authorization = mindbodyToken_(p, headers);
  var tz = Session.getScriptTimeZone();
  return cached_('mbSales', MINDBODY_SALES_EVERY_HOURS, function () { return mindbodySales_(headers, monthStart, tz); })
    .concat(cached_('mbMembers', MINDBODY_MEMBERS_EVERY_HOURS, function () { return mindbodyMembers_(headers, monthStart); }));
}

// Every sale this month, Stripe-synced ones included, minus returns.
function mindbodySales_(headers, monthStart, tz) {
  var start = Utilities.formatDate(monthStart, tz, "yyyy-MM-dd'T'00:00:00");
  var end = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'23:59:59");
  var total = 0, count = 0;
  mbPages_('sale/sales?request.startSaleDateTime=' + start + '&request.endSaleDateTime=' + end, 'Sales', headers,
    function (sale) {
      count++;
      (sale.Payments || []).forEach(function (pay) { total += Number(pay.Amount) || 0; });
    });
  return [['mindbody', 'revenue_month', round2_(total)], ['mindbody', 'sales_month', count]];
}

// Clients whose Mindbody status is "Active" (an active membership), and how
// many of them were added this month.
function mindbodyMembers_(headers, monthStart) {
  var active = 0, newThisMonth = 0;
  mbPages_('client/clients?', 'Clients', headers, function (c) {
    if (String(c.Status || '').toLowerCase() !== 'active') return;
    active++;
    if (c.CreationDate && new Date(c.CreationDate) >= monthStart) newThisMonth++;
  });
  return [['mindbody', 'active_members', active], ['mindbody', 'new_members_month', newThisMonth]];
}

function mbPages_(path, key, headers, each) {
  for (var offset = 0, page = 0; page < 100; page++) {
    var res = fetchJson_(MB + path + (/[?&]$/.test(path) ? '' : '&') + 'request.limit=200&request.offset=' + offset, headers);
    var list = res[key] || [];
    list.forEach(each);
    offset += list.length;
    if (!list.length || offset >= ((res.PaginationResponse || {}).TotalResults || 0)) break;
  }
}

function mindbodyToken_(p, headers) {
  var res = UrlFetchApp.fetch(MB + 'usertoken/issue', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'Api-Key': headers['Api-Key'], 'SiteId': headers.SiteId },
    payload: JSON.stringify({ Username: p.MINDBODY_USERNAME, Password: p.MINDBODY_PASSWORD })
  });
  if (res.getResponseCode() >= 300) throw new Error('Mindbody login failed (' + res.getResponseCode() + ')');
  return 'Bearer ' + JSON.parse(res.getContentText()).AccessToken;
}

function cached_(key, hours, fn) {
  var props = PropertiesService.getScriptProperties();
  var hit = props.getProperty('cache_' + key);
  if (hit) {
    var saved = JSON.parse(hit);
    if (Date.now() - saved.at < hours * 3600 * 1000) return saved.rows;
  }
  var rows = fn();
  props.setProperty('cache_' + key, JSON.stringify({ at: Date.now(), rows: rows }));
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
