# ContextCue (phase 1, single admin)

A small website where you sign in, upload your own list (CSV, Word or text) of YouTube videos and channels plus your
context rules, score and approve them, and download a placement list for Google Ads.
No YouTube scraping and no YouTube API key. You supply the list.

## What it does
1. Sign in with the login ID and password you set in Netlify.
2. Upload CSV / .docx / .txt files, or paste text. It reads:
   - rules, one per line: `target: fitness, nutrition`, `exclude: violence, politics`, `min safety: 70`, `brand:`, `product:`, `notes:`
     (in a CSV: `target,fitness,nutrition`)
   - every YouTube video or channel link. A CSV may have a header row such as `url,title,context,channel`.
     In plain text or Word you can write `link | title | context`. Word tables work (one row per link).
3. Optional: **Fetch video titles** (uses YouTube's public oEmbed lookup, no key).
4. **Score**: Claude if you set `ANTHROPIC_API_KEY`, otherwise a keyword check. Items that hit an excluded context or fall below
   your minimum safety score are marked rejected.
5. Approve or reject, then **Download CSV** or **Copy URLs** and add them under Content > Placements in your Google Ads campaign.

## Deploy on Netlify
1. Put this folder in a GitHub repository (Netlify installs the packages and builds the functions itself).
2. In Netlify: Add new site > Import an existing project > pick the repository. Leave the build command empty.
   Publish directory `public` and functions folder are already set in `netlify.toml`.
3. Site configuration > Environment variables, add:

   | Name | Value |
   |---|---|
   | `ADMIN_USER` | the login ID you want |
   | `ADMIN_PASSWORD` | a long password |
   | `SESSION_SECRET` | any random text of 32+ characters |
   | `ANTHROPIC_API_KEY` | optional, turns on Claude scoring |
   | `ANTHROPIC_MODEL` | optional, defaults to `claude-sonnet-5-5` |

4. Trigger a deploy. Until the three required variables exist, login refuses everyone (there is no default password).
   Changing a variable needs a new deploy to take effect.

Command-line alternative: `npm install -g netlify-cli`, then `netlify deploy --prod`.
Dragging the folder onto Netlify's manual-deploy page is not recommended: it does not install the packages the functions need.

## Run it on your computer
```bash
npm install
ADMIN_USER=admin ADMIN_PASSWORD=your-password SESSION_SECRET=some-random-32-plus-characters npm run dev
# open http://localhost:8888  (data is kept in .local-data/)
npm test
```

## Moving away from Netlify later
- All data access is in `netlify/lib/store.mjs` (4 methods). Swap it for any database.
- The API is plain JavaScript in `netlify/lib/router.mjs` and works with any host that can run Node 18+ and the standard `Request` / `Response`.
- Scoring is one file, `netlify/lib/score.mjs`.
- Records are saved under an organization id (`org/default/...`), so a multi-customer version needs no data migration.

## Limits to know about
- Scoring judges from the title, channel and your context label. It does not watch the video or read captions.
- Word hyperlinks that show text such as "click here" lose their address. Paste the full URL as text.
- Netlify functions stop after about 10 seconds on the free plan, so scoring runs in small batches of 8.
- Direct upload into Google Ads (instead of the CSV) is not included.
