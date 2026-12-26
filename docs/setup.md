# Putting it online

These steps need your own accounts, so they are yours to do. Everything here is free.

## 1. GitHub

1. Create an empty **public** repository.
2. Push this folder to its `main` branch.

## 2. Cloudflare

1. Sign up, then open **R2** and switch it on. It goes through a checkout. Up to 10 GB of storage is free, and the upload script stops at 5 GB.
2. Create a bucket called `cairn-trails`.
3. In R2, create an API token with **Object Read & Write** on that bucket. Keep the access key ID and the secret.
4. In **My Profile → API Tokens**, create a token from the **Edit Cloudflare Workers** template.
5. Note your account ID from the Workers overview page.

## 3. Secrets

In the GitHub repository, open **Settings → Secrets and variables → Actions** and add:

| Secret | From |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | step 2.5 |
| `CLOUDFLARE_API_TOKEN` | step 2.4 |
| `R2_ACCESS_KEY_ID` | step 2.3 |
| `R2_SECRET_ACCESS_KEY` | step 2.3 |

## 4. First run

1. In **Actions**, run **Test and publish the site**. The log ends with your `workers.dev` address.
2. Run **Build trail regions**. After that it repeats every Thursday.

## 5. iPhone

1. Add a repository **variable** (not a secret) called `SITE_URL` with your `workers.dev` address.
2. Push a tag such as `v0.1.0`. **Build the iPhone app** attaches `Cairn.ipa` and `source.json` to the release.
3. Install [SideStore](https://docs.sidestore.io/docs/installation/prerequisites) on the phone, then add this source to it: `https://github.com/OWNER/REPO/releases/latest/download/source.json`

If sideloading does not work, open the site in Safari and use **Share → Add to Home Screen**.

## Adding a region

Add an entry to `data/regions.json` with an id, a name, an outline file and the extracts it needs. Extract names are paths on [download.openstreetmap.fr](https://download.openstreetmap.fr/extracts/), such as `europe/austria/salzburg`. Start the name with `geofabrik:` to use [Geofabrik](https://download.geofabrik.de/) instead, such as `geofabrik:north-america/us/alabama`. The outline is a GeoJSON polygon in `data/regions/`. Set `named_paths` to `true` where few hikes are mapped as marked routes, as in the USA: paths that touch and share a name are then listed as trails. Set `sections` to `true` to list marked routes with gaps as numbered sections, and `official` to `usgs` in the USA to use official trails first.

## Before sharing it widely

- Valhalla's public server asks published apps to get in touch. The app sends the id `cairn-hiking` with each request; change it in `app/src/lib/config.ts` when the app has its real name.
- OpenFreeMap's terms require whoever adds it to a site to be 18 or older.
