// Writes the SideStore source file for a release. SideStore reads it to offer updates.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
const [ipa, version, repo] = process.argv.slice(2);
const { appId, appName } = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
const download = `https://github.com/${repo}/releases/download/v${version}/${ipa}`;
const icon = `https://raw.githubusercontent.com/${repo}/main/app/static/icon-512.png`;
writeFileSync(
	'source.json',
	JSON.stringify(
		{
			name: appName,
			identifier: `${appId}.source`,
			apps: [
				{
					name: appName,
					bundleIdentifier: appId,
					developerName: repo.split('/')[0],
					subtitle: 'Free hiking map',
					localizedDescription: 'Trails, offline areas, route drawing, 3D and a peak viewer.',
					iconURL: icon,
					versions: [{ version, date: new Date().toISOString(), downloadURL: download, size: statSync(ipa).size, minOSVersion: '17.0' }],
					appPermissions: { entitlements: [], privacy: { NSLocationWhenInUseUsageDescription: 'Shows where you are on the map and records your hike.' } }
				}
			],
			news: []
		},
		null,
		2
	)
);
