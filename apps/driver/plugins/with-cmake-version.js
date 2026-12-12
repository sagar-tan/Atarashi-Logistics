/**
 * Local Windows builds only: pins the app module's CMake to ATARASHI_CMAKE_VERSION (e.g. 3.31.6) when set.
 * CMake 3.22.1's bundled ninja 1.10 cannot create the >260-character object paths that
 * react-native-gesture-handler's codegen produces; ninja 1.12 (CMake 3.31) can. Unset = AGP default.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// atarashi-cmake-version';

module.exports = function withCmakeVersion(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.contents.includes(MARKER)) return cfg;
    cfg.modResults.contents += `
${MARKER}
if (System.getenv('ATARASHI_CMAKE_VERSION')) {
    android { externalNativeBuild { cmake { version System.getenv('ATARASHI_CMAKE_VERSION') } } }
}
`;
    return cfg;
  });
};
