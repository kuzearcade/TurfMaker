# Hosting on Cloudflare Workers

The one-file build (`index-full.html`: editor plus the MAME WebAssembly test emulator) can be served as a
Cloudflare Worker with static assets. There is no Worker script: Cloudflare serves the files in `dist/site/`.
The page still makes no network requests; users' ROM and BIOS files never leave their browser.

## What gets deployed

`npm run build:cf` runs `npm run build`, `package-emu.mjs --full` and `tools/cf/build-site.mjs`, which writes:

| Path | Content |
|---|---|
| `/` (`index.html`) | `dist/index-full.html` (about 8 MiB; Cloudflare compresses it for the browser) |
| `/licences/` | Turf Maker `LICENSE`, `THIRD_PARTY_NOTICES`, fflate and fast-xml-parser licences |
| `/licences/mame/` | MAME `COPYING`, `SOURCE-OFFER.txt` and the texts from MAME's `docs/legal` |
| `/source/build-mame-wasm.sh` | The engine build script (part of the emulator's corresponding source, with the `mame0285` tag) |
| `_headers` | Read by Cloudflare, not served: `nosniff`, `no-referrer`, a Permissions-Policy, `no-cache` on the page |

The script refuses a page without the emulator, MAME licence or MIT licence blocks, and any file over
Cloudflare's 25 MiB per-asset limit. `dist/` is gitignored, so none of this is committed, and
`npm run audit` scans `dist/site/` with the rest of `dist/`. The Worker is configured in `wrangler.jsonc`.

## Automatic deploys (GitHub Actions)

`.github/workflows/deploy.yml` runs on every push to `main` (and by hand from the Actions tab). It type-checks,
runs the unit tests, builds the engine from source, builds the site, runs the leak audit and deploys with
`wrangler deploy`.

Cloudflare's own Git-connected builds are not used: they stop after 20 minutes on 2–4 vCPUs, which is too
short for a MAME build. The workflow caches the built engine (`ntmneo.js`, `ntmneo.wasm` and MAME's licence
texts, not the source tree), keyed on `tools/emu/build-mame-wasm.sh`. The first run, and any run after the
build script changes, builds MAME from scratch, which can take an hour or more on a hosted runner. Later runs
take a few minutes. To force a rebuild, run the workflow by hand with *Ignore the cached MAME engine* ticked.

### One-time setup

1. In the Cloudflare dashboard, copy your **Account ID** (Workers & Pages overview, or any zone's overview).
2. Create an API token: *My Profile → API Tokens → Create Token → Edit Cloudflare Workers* template, limited to
   your account (and to your zone if you will use a custom domain).
3. In the GitHub repository: *Settings → Secrets and variables → Actions*, add
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. Push to `main`. The first deploy creates the Worker `turfmaker` at `https://turfmaker.<your-subdomain>.workers.dev`.
5. Optional: add a custom domain under the Worker's *Settings → Domains & Routes*.

## Deploying from this machine

With the engine already built in `local/emu/build/mame` and Wrangler logged in (`npx wrangler@4 login`):

```
npm run deploy:cf      # build:cf, audit, wrangler deploy
```

## Legal notes

The hosted page distributes the GPL emulator, so the licence texts and the source offer must stay reachable:
they are embedded in the page (Help → Legal) and served under `/licences/`. The corresponding source is the
unmodified MAME `mame0285` tag plus `tools/emu/build-mame-wasm.sh`, which the site serves at
`/source/build-mame-wasm.sh`. The source offer also points to the Turf Maker GitHub repository, so keep it
public. See [legal.md](legal.md).
