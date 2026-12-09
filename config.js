// Dashboard settings. Nothing in here is secret.
//
// FEED_CSV_URL: the "Publish to web" CSV link for ONLY the "Dashboard Feed" tab
// of "The Gym 518 | Campaign Lead Tracker". That tab holds totals and first
// name + last initial only (no emails or phone numbers).
// Leave it empty to show the built-in SAMPLE numbers.
window.DASHBOARD_CONFIG = {
  FEED_CSV_URL: "",
  // How often an open page re-checks the sheet, in minutes.
  REFRESH_MINUTES: 10
};
