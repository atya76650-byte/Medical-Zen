# Medical Zen — GitHub Export Checklist

## 1. Current Repository State

- **Git initialized in this sandbox?** **No** (no `.git/` directory exists in `/app/applet`). No commits, branches, or remotes have been fabricated.
- **Confirmed Workspace Baseline:**
  - Firebase Project ID: `gen-lang-client-0497592472`
  - Firestore Database ID: `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`
  - Storage Bucket: `gen-lang-client-0497592472.firebasestorage.app`
- **No destructive changes performed:** Firebase config, rules, Cloud Functions, and the 253k+ medicine dataset remain intact.

---

## 2. Large Files Check (Excluding `node_modules/` & `dist/`)

| File | Size | GitHub Limit (100 MB) | Recommendation |
| --- | --- | --- | --- |
| `server-data/indian_medicines_250k.csv.gz` | **6.3 MB** | Well under 100 MB | Safe to commit directly to a private GitHub repo, or optionally track via **Git LFS** if you expect frequent dataset updates. |

Optional Git LFS setup (only if desired):
```bash
git lfs install
git lfs track "server-data/*.csv.gz"
git add .gitattributes
```

---

## 3. Secret & Artifact Hygiene

Verified `.gitignore` excludes:
- `node_modules/`, `build/`, `dist/`, `coverage/`, `dev-dist/`, `server.js`
- `.playwright-cli/`
- `*.log`, `firebase-debug.log*`
- `.env*` (while explicitly keeping `!.env.example`)

Before pushing to GitHub, verify:
- [ ] No `.env`, `.env.local`, service account JSONs, private keys, or API secrets are staged.
- [ ] Review `firebase-applet-config.json`: contains **public** Firebase client config (not a server secret), and verify Firestore/Storage rules remain strict.
- [ ] Keep the target GitHub repository **Private** during migration to Cloudflare Workers + CockroachDB.

---

## 4. Recommended Export Steps (AI Studio or Local CLI)

### Option A — AI Studio GitHub Sync
Use the inline **GitHub** action button in AI Studio to push this workspace to a new private repository without overwriting any unrelated `main` branch.

### Option B — Local Git CLI (After Downloading Export)
```bash
git init -b main
git add .
git status --short          # Confirm no .env*, logs, dist/, or server.js
git commit -m "feat: Medical Zen frontend baseline with /api/v1/ contract"
git remote add origin https://github.com/<your-org-or-user>/<private-repo>.git
git push -u origin main
```

---

## 5. Post-Export Verification Commands

```bash
npm install
npm run lint
npm run build
npx --yes tsx --test src/domain/*.test.ts src/api/apiClient.test.ts src/i18n/i18n.test.ts src/lib/*.test.ts server/*.test.ts src/services/repositories/firestoreUtils.test.ts scripts/migrate-catalogue.test.ts
```

Confirm PWA artifacts exist after `npm run build`:
- `dist/manifest.webmanifest`
- `dist/sw.js`
- `dist/icon-192.png`
- `dist/icon-512.png`
- `dist/icon-maskable-512.png`
