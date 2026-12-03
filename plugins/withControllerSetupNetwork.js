// Lets the app talk plain HTTP to the controller's setup hotspot (http://192.168.4.1) and nothing
// else. Android blocks cleartext HTTP by default; everything else (Firebase) stays HTTPS-only.
// Debug builds get their own copy that also allows cleartext, so `expo start` over LAN keeps working.
const fs = require('fs/promises');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const FILE = 'network_security_config.xml';
const RELEASE = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">192.168.4.1</domain>
  </domain-config>
</network-security-config>
`;
const DEBUG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`;

module.exports = function withControllerSetupNetwork(config) {
  config = withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    return c;
  });
  return withDangerousMod(config, [
    'android',
    async (c) => {
      const root = c.modRequest.platformProjectRoot;
      for (const [variant, xml] of [
        ['main', RELEASE],
        ['debug', DEBUG],
      ]) {
        const dir = path.join(root, 'app/src', variant, 'res/xml');
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, FILE), xml);
      }
      return c;
    },
  ]);
};
