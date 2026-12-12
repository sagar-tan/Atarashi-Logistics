/**
 * Signs local release builds (assembleRelease / bundleRelease) with the Play upload key instead of the
 * debug keystore. The key itself never enters the repo: its location and passwords come from these
 * environment variables at build time, and when they are missing the build keeps Expo's default.
 *
 *   ATARASHI_UPLOAD_STORE_FILE      absolute path to the .jks upload keystore
 *   ATARASHI_UPLOAD_STORE_PASSWORD
 *   ATARASHI_UPLOAD_KEY_ALIAS
 *   ATARASHI_UPLOAD_KEY_PASSWORD
 *
 * EAS cloud builds ignore this: EAS signs with its own stored credentials.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// atarashi-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (gradle.includes(MARKER)) return cfg;

    const signingBlock = `
        release { ${MARKER}
            if (System.getenv('ATARASHI_UPLOAD_STORE_FILE')) {
                storeFile file(System.getenv('ATARASHI_UPLOAD_STORE_FILE'))
                storePassword System.getenv('ATARASHI_UPLOAD_STORE_PASSWORD')
                keyAlias System.getenv('ATARASHI_UPLOAD_KEY_ALIAS')
                keyPassword System.getenv('ATARASHI_UPLOAD_KEY_PASSWORD')
            }
        }`;
    // Add a release signing config next to the template's debug one.
    gradle = gradle.replace(/signingConfigs\s*\{/, (m) => `${m}${signingBlock}`);
    // In the release build type, use it when the key is provided; otherwise keep the debug key.
    gradle = gradle.replace(
      /(release\s*\{[^{}]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig System.getenv('ATARASHI_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug`
    );
    cfg.modResults.contents = gradle;
    return cfg;
  });
};
