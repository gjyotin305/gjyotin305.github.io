# Welcome to your Lovable project

## Project info

**URL**: https://lovable.dev/projects/43970ed0-35af-4ad5-90e3-ae2229690f77

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/43970ed0-35af-4ad5-90e3-ae2229690f77) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Start the development server with auto-reloading and an instant preview.
npm run dev
```

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## Deploy

The site is served by GitHub Pages from the `gh-pages` branch at `https://<site-domain>`. The JLENS console
(`/artifacts/jlens/`) also needs a Cloudflare Worker, `proxy/jlens-worker`, which holds the model servers' URLs and
keys.

### The site

**Automatic:** every push to `main` runs [.github/workflows/deploy.yml](.github/workflows/deploy.yml). It runs
`npm ci && npm run build`, writes `dist/artifacts/jlens/config.json` from two repository secrets, and publishes
`dist/` to `gh-pages`. To redeploy without a push, run it from the **Actions** tab (**Run workflow**).

| Repository secret | Value |
|---|---|
| `JLENS_PROXY_URL` | the Worker's URL, printed by `npx wrangler deploy` |
| `JLENS_TURNSTILE_SITEKEY` | the Turnstile widget's site key (public) |

```sh
gh secret set JLENS_PROXY_URL --body "<proxy-url>"
gh secret set JLENS_TURNSTILE_SITEKEY --body "<site key>"
```

If either secret is missing, the site still deploys, but the console shows "offline" or cannot send.

**Manual fallback:** `npm run deploy` builds locally and pushes `dist/` to `gh-pages`. The console config then comes
from your local `public/artifacts/jlens/config.json` (git-ignored):

```json
{ "proxy": "<proxy-url>", "turnstile": "<site key>" }
```

`package-lock.json` must match `package.json`, or `npm ci` fails in the workflow: run `npm install` and commit the
lockfile after changing dependencies.

### The JLENS Worker

The Worker is deployed separately from the site, with [wrangler](https://developers.cloudflare.com/workers/wrangler/):

```sh
cd proxy/jlens-worker
npx wrangler login            # once
npx wrangler deploy           # after changing worker.js or wrangler.toml
```

It needs three secrets (`npx wrangler secret put <NAME>`, then paste the value; they are never committed):

| Worker secret | Value |
|---|---|
| `ENDPOINTS` | `[{"name":"qwen","url":"https://…/v1","key":"…","models":["Qwen/Qwen3.5-9B"]}, {"name":"inkling", …}]` |
| `TURNSTILE_SECRET` | the Turnstile widget's secret key |
| `TICKET_SECRET` | any long random string, e.g. `python3 -c "import secrets; print(secrets.token_urlsafe(48))"` |

What it enforces, set at the top of [worker.js](proxy/jlens-worker/worker.js):

- `TURNS_PER_DAY` (10): chat turns per visitor per model per day, counted per IP (IPv6 per /64)
- `MAX_TOKENS` (512) and `MAX_TOP_K` (10) per turn
- `WARM_MS` (300 s): match Modal's `scaledown_window`; it decides when a model shows as "asleep"

Opening the page never reaches Modal. Only a counted turn does, after passing Turnstile, so a cold model starts
when the first message is sent.

**Turnstile:** the widget (Cloudflare dashboard → Turnstile) must list `<site-domain>` and `localhost` as
hostnames. Its site key goes in the `JLENS_TURNSTILE_SITEKEY` GitHub secret, and its secret key in the Worker's
`TURNSTILE_SECRET`.

**Adding a model:** add it to the right deployment's `models` in `ENDPOINTS`, add it to `KNOWN_MODELS` in
[public/artifacts/jlens/index.html](public/artifacts/jlens/index.html), and add its layer range to `KNOWN_LAYERS`
there to skip the layer probe.

### Running locally

```sh
npm install
npm run dev        # http://localhost:8080
```

- Blog: http://localhost:8080/blog
- Artifacts: http://localhost:8080/artifacts
- JLENS console: http://localhost:8080/artifacts/jlens/index.html, which needs the local `config.json` above

### Adding content

- **Blog post:** put the Markdown in `public/blogs/` and add an entry to [src/data/blogIndex.ts](src/data/blogIndex.ts).
  Set `artifactId` to show an `[ artifact ]` chip on its card.
- **Artifact:** put a standalone page at `public/artifacts/<id>/index.html` and add an entry to
  [src/data/artifactsIndex.ts](src/data/artifactsIndex.ts).

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/features/custom-domain#custom-domain)
