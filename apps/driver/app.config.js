/**
 * Extends app.json (which stays the main config). Adds Firebase for Android push only when
 * google-services.json is present, so builds without it still work (push token registration then
 * fails gracefully and the app keeps polling).
 *
 * The file comes from the company Firebase project (Android app for this package). The FCM V1
 * service-account key for sending is uploaded to EAS separately. See the push section of the PR.
 */
const fs = require('node:fs');
const path = require('node:path');

const GOOGLE_SERVICES = './google-services.json';

module.exports = ({ config }) => {
  if (!fs.existsSync(path.join(__dirname, GOOGLE_SERVICES))) return config;
  return { ...config, android: { ...config.android, googleServicesFile: GOOGLE_SERVICES } };
};
