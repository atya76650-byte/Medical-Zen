# Medical Zen — Pre-Restoration Firebase Workspace Verification

**Audit Date:** 2026-12-19  
**Audit Type:** Read-Only Forensic Audit (no source files, Firebase configs, env vars, or cloud resources modified)  
**Expected Restored Project:** `magnificent-handbook-15wls`  
**Expected Restored Database:** `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f`  
**Current Workspace Project:** `gen-lang-client-0497592472`  
**Current Workspace Database:** `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`

> Secrets, API keys, app IDs, OAuth client IDs, and tokens were **not** printed or recorded in this report.

---

## 1. Executive Summary

- The current workspace is consistently wired to Firebase project **`gen-lang-client-0497592472`** and named Firestore database **`ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`** across `.firebaserc`, `firebase.json`, `firebase-applet-config.json`, `functions/firebase-applet-config.json`, `storage.rules`, `scripts/run-emulator-tests.mjs`, `server/auth.test.ts`, and `src/lib/firebaseConfig.test.ts`.
- **There is no `.git` repository, no local Git history, no branches, and no connected GitHub remote accessible inside this container.** Therefore, historical recovery of the `magnificent-handbook-15wls` workspace or its missing markdown reports cannot be performed here.
- **All 8 requested restored baseline/phase reports are missing** from the workspace. `server/auth.ts` exists on disk only because it was newly authored in the immediately preceding turn of this conversation (`Dec 19 15:12`), **not** recovered from the older restored workspace.
- **Firebase CLI (`15.39.0`) is unauthenticated** (no user OAuth session/tokens; `gcloud` is not installed). Running read-only `firebase projects:list` fell back to auto-auth and returned **HTTP 403** (`Firebase Management API` disabled/not used in sandbox project `1025953952896`). Existence, access, database listing, and billing status for `magnificent-handbook-15wls` are therefore **NOT VERIFIED**.
- **Final Conclusion:** **D. RESTORED WORKSPACE CANNOT CURRENTLY BE VERIFIED.**

---

## 2. Exact Local Project & Database Identifiers (Audit A)

| File | Firebase Project ID | Firestore Database ID | Storage Bucket / Notes | Classification |
| --- | --- | --- | --- | --- |
| `.firebaserc` | `gen-lang-client-0497592472` | *(not defined here)* | Default project alias only. | **PASS** (matches current workspace) |
| `firebase.json` | *(not defined here)* | `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | Rules: `firestore.rules`, `storage.rules`; Indexes: `firestore.indexes.json`; Functions runtime: `nodejs20`; Hosting rewrites `!/__/**` -> `/index.html`. | **PASS** (matches current workspace) |
| `firebase-applet-config.json` | `gen-lang-client-0497592472` | `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | `authDomain`: `gen-lang-client-0497592472.firebaseapp.com`; `storageBucket`: `gen-lang-client-0497592472.firebasestorage.app`; `hasApiKey: true`, `hasAppId: true`, `hasMessagingSenderId: true`, `hasOAuthClientId: true`, `hasMeasurementId: false`, `hasRecaptchaSiteKey: false`. *(No secrets printed.)* | **PASS** (matches current workspace) |
| `functions/firebase-applet-config.json` | `gen-lang-client-0497592472` | `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | Identical non-secret identifier fields to root `firebase-applet-config.json`. | **PASS** (matches current workspace) |
| `firestore.rules` | *(dynamic)* | `{database}` wildcard (`match /databases/{database}/documents`) | Uses `$(database)` dynamically on line 28; zero hardcoded project or DB IDs. | **PASS** |
| `storage.rules` | *(implicit bucket)* | `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | Lines 9–11 reference `/databases/ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523/documents/memberships/...`. | **PASS** (matches current workspace) |
| `firestore.indexes.json` | *(none)* | *(none)* | Zero hardcoded project or DB IDs (25 composite index definitions across collections). | **PASS** |
| `functions/tsconfig.json` & `functions/src/firebaseAdmin.ts` | Reads `firebase-applet-config.json` / env | Reads `firebase-applet-config.json` / env | Strictly rejects mismatches between env vars and `firebase-applet-config.json` outside `demo-*` emulator mode. | **PASS** |
| `package.json` | *(none)* | *(none)* | Root React 19 + Vite 8 + Express 4 app (`dev`: `tsx server.ts`, `start`: `node server.js`, `build`: Vite + esbuild `server.ts`). | **PASS** |
| `metadata.json` | *(none)* | *(none)* | App name: `"Remix Medical Zen"`. | **PASS** (confirms remixed workspace) |
| `scripts/import-catalogue.ts` & `scripts/migrate-catalogue.ts` | Reads `firebase-applet-config.json` | Reads `firebase-applet-config.json` | Both scripts dynamically load `firebase-applet-config.json` and refuse conflicting overrides without `--allow-override`. | **PASS** |
| `src/lib/firebaseConfig.test.ts` | Asserts `gen-lang-client-0497592472` | Asserts `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | Explicitly locks config, `storage.rules`, `firebase.json`, and `.firebaserc` to the current workspace identifiers. | **PASS** (matches current workspace) |
| `scripts/run-emulator-tests.mjs` | `demo-medicalzen` (emulator) | `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | Matches current workspace DB ID (updated earlier in this conversation). | **PASS** |
| **`tests/firebase.emulator.test.ts`** | `demo-medicalzen` (line 53); guards `!== 'magnificent-handbook-15wls'` (line 227) | **`ai-studio-medicalzen-b8f43809-898e-402c-bcd0-6612d15039ec`** (line 54) | **Inconsistency:** Hardcodes a *third*, older database ID (`b8f43809`), differing from both the current workspace (`31fd0ead`) and the expected restored database (`e58a6c6c`). | **FAIL** (stale test constant) |
| **`docs/catalogue-migration.md`** | Mentions **`magnificent-handbook-15wls`** (line 43 comment) | Mentions **`ai-studio-medicalzen-b8f43809-898e-402c-bcd0-6612d15039ec`** (line 43 comment) | **Inconsistency:** Documentation comment references an earlier project/database pairing. | **FAIL** (stale doc comment) |
| **`PROJECT_REVIEW_REPORT.md`** | *(none)* | *(none)* | Line 4 records Applet ID `b8f43809-898e-402c-bcd0-6612d15039ec` (dated `2026-10-20`). | **INFO** (historical provenance) |

### Configuration Inconsistency Summary
- **Active runtime configs** are 100% consistent with `gen-lang-client-0497592472` / `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`.
- **No active config file** references `magnificent-handbook-15wls` or `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f`.
- **Stale leftovers** in `tests/firebase.emulator.test.ts` (line 54) and `docs/catalogue-migration.md` (line 43) still reference an even earlier database ID (`ai-studio-medicalzen-b8f43809-898e-402c-bcd0-6612d15039ec`).

---

## 3. Git Branches & Commits Inspected (Audit B)

| Check | Result | Evidence |
| --- | --- | --- |
| `.git` directory present | **FAIL (None)** | `NO .git DIRECTORY FOUND` in `/app/applet` (`ls -la .` confirms no `.git/` directory). |
| Git remotes (`git remote -v`) | **NOT VERIFIED** | Unavailable because no `.git` repository exists in the workspace. |
| Git branches / tags / reflog | **NOT VERIFIED** | Unavailable because no `.git` repository exists in the workspace. |
| GitHub repository history | **NOT VERIFIED** | No Git remote, GitHub credentials, or `GIT*` env vars exist in this container (`RELEVANT_ENV_VAR_NAMES: ["CLOUD_RUN_TIMEOUT_SECONDS","GOOGLE_RUNTIME"]`). |
| Parent directory (`/app`) archives | **None found** | `/app` contains only `applet`, `cloudsql`, `cloud_sql_proxy`, `control-plane-api`, `.dev.pid`, and `start.sh`. |

---

## 4. Restored Source Recovery Findings (Audit B)

| Requested Artifact | Present in Current Workspace? | Found in Git / Branches / GitHub? | Notes / Provenance | Classification |
| --- | --- | --- | --- | --- |
| String `magnificent-handbook-15wls` | Only in stale comment/guard/report | **NOT VERIFIED** (no `.git`) | Hits: `docs/catalogue-migration.md:43`, `tests/firebase.emulator.test.ts:227`, `MEDICAL_ZEN_MASTER_IMPLEMENTATION_STATUS.md:8`, and uploaded prompt attachment. Zero active config hits. | **FAIL** (not active config) |
| String `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f` | Only in report / prompt attachment | **NOT VERIFIED** (no `.git`) | Hits: `MEDICAL_ZEN_MASTER_IMPLEMENTATION_STATUS.md:8` and uploaded prompt attachment (`step_534_media_0.txt`). Zero code/config hits. | **FAIL** (not found in code) |
| `server/auth.ts` | **YES (newly created this session)** | **NOT VERIFIED** (no `.git`) | File timestamp is `Dec 19 15:12` (created in the preceding turn of this conversation for `gen-lang-client-0497592472`). **NOT** recovered from the `magnificent-handbook-15wls` restored workspace. | **NOT VERIFIED** (not from restored snapshot) |
| `MEDICAL_ZEN_RESTORED_BASELINE_AUDIT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `MEDICAL_ZEN_FINAL_BUILD_ROADMAP.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `PHASE_0_IMPLEMENTATION_REPORT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `PHASE_1A_IMPLEMENTATION_REPORT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `PHASE_1B_IMPLEMENTATION_REPORT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `PHASE_1C_IMPLEMENTATION_REPORT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `PHASE_1D_IMPLEMENTATION_REPORT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |
| `PHASE_1E_IMPLEMENTATION_REPORT.md` | **NO** | **NOT VERIFIED** (no `.git`) | Missing in workspace. | **FAIL** |

All markdown files actually present in the repo:
- `./docs/branch-migration.md`
- `./docs/catalogue-migration.md`
- `./MEDICAL_ZEN_MASTER_IMPLEMENTATION_STATUS.md`
- `./PROJECT_REVIEW_REPORT.md`

---

## 5. Firebase Project Existence & Access Findings (Audit C)

| Check | Command / Source (Read-Only) | Actual Result | Classification |
| --- | --- | --- | --- |
| Firebase CLI installed | `which firebase` / `firebase --version` | `/usr/local/bin/firebase`, version `15.39.0`. | **PASS** |
| `gcloud` CLI installed | `which gcloud` | `NO_GCLOUD_CLI`. | **FAIL** (unavailable) |
| User OAuth login in CLI | Inspected `~/.config/configstore/firebase-tools.json` metadata only (no tokens printed) | `hasUser: false`, `userEmail: null`, `hasTokens: false`, `activeProjectsKeys: []`, `hasAdditionalAccounts: 0`. | **FAIL** (not logged in) |
| Project listing (`firebase projects:list`) | `firebase projects:list --json` | Auto-auth failed (`No OAuth tokens found`); API returned **HTTP 403** (`Firebase Management API has not been used in project 1025953952896 before or it is disabled`). | **NOT VERIFIED** |
| Existence/access of `magnificent-handbook-15wls` | Could not query Firebase Management API | Cannot confirm existence, ownership, or IAM access from this environment. | **NOT VERIFIED** |
| Billing status of `magnificent-handbook-15wls` | Requires authenticated Billing/Firebase API | Cannot inspect billing status without owner-authenticated CLI or Console access. | **NOT VERIFIED** |
| Firebase CLI active project identification | `.firebaserc` / configstore | `.firebaserc` maps `default` -> `gen-lang-client-0497592472`; CLI configstore has no active project overrides. | **PASS** (identifies current workspace only) |

*(Note: The transient `firebase-debug.log` generated solely by running the read-only `firebase projects:list` command was removed to avoid leaving stray artifacts in the workspace.)*

---

## 6. Firestore Database Existence Findings (Audit C)

| Target Database | Project | Verified via Authorized Read-Only API? | Classification |
| --- | --- | --- | --- |
| `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f` | `magnificent-handbook-15wls` | No — CLI is unauthenticated and returned HTTP 403. No customer/business documents were read. | **NOT VERIFIED** |
| `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` | `gen-lang-client-0497592472` | Referenced locally in `firebase.json`, `firebase-applet-config.json`, `storage.rules`, and `metadata` context, but cloud listing could not be performed via unauthenticated CLI. | **NOT VERIFIED** |
| `ai-studio-medicalzen-b8f43809-898e-402c-bcd0-6612d15039ec` | *(historical/stale test & doc refs)* | Not queried; stale local reference only. | **NOT VERIFIED** |

---

## 7. Differences Between the Two Workspaces (Audit D)

| Dimension | Expected Restored Workspace (`magnificent-handbook-15wls`) | Current Workspace (`gen-lang-client-0497592472`) |
| --- | --- | --- |
| Active Firebase Project | `magnificent-handbook-15wls` *(cannot be verified from here)* | `gen-lang-client-0497592472` *(confirmed in all active configs)* |
| Active Firestore Database | `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f` *(cannot be verified from here)* | `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` *(confirmed in all active configs)* |
| Prior Baseline & Phase 0–1E Reports | Referenced in pasted prompt (9 markdown files expected) | **None present** in this workspace. |
| Express API Auth (`server/auth.ts`) | Claimed in pasted prompt (cannot inspect original file here) | **Present (`Dec 19 15:12`)**, newly implemented in the previous turn for `gen-lang-client-0497592472` (RS256 JWT + Firestore REST membership/RBAC + rate limits + CORS + security headers + `src/lib/authFetch.ts` + `server/auth.test.ts`). |
| Which workspace is the intended restored app? | **Cannot be verified** without access to the other AI Studio applet, GitHub repo, or local backup. | Clearly a **remixed fork** (`metadata.json` name `"Remix Medical Zen"`). |
| Which workspace is more complete? | **NOT VERIFIED** (source unavailable for side-by-side diff). | Contains full React 19 UI, Landing Page & `/login`, 253k+ Indian medicines index, 39+ Cloud Functions sources, `firestore.rules` (ESLint clean), and hardened Express auth (113/113 root unit tests passing; 10 pre-existing scanner TS errors remain; `functions/node_modules` missing). |
| Valuable changes in current workspace to preserve | N/A | **YES — preserve:** `server/auth.ts`, `server/auth.test.ts`, hardened `server.ts`, `src/lib/authFetch.ts`, updated `/api/*` callers, `src/pages/LandingPage.tsx`, `src/pages/LoginPage.tsx`, pricing updates (Starter ₹299 / Pro ₹499), `server-data/indian_medicines_250k.csv.gz`, and `package.json` `test:unit` additions. |

---

## 8. Evidence Summary for Every Conclusion

1. **Active config identity:** Direct JSON inspection of `.firebaserc`, `firebase.json`, `firebase-applet-config.json`, `functions/firebase-applet-config.json`, plus line-level checks on `storage.rules:9-11`, `scripts/run-emulator-tests.mjs:5`, and `src/lib/firebaseConfig.test.ts:14,17,94,108,114`.
2. **No Git recovery path:** Shell check confirmed `NO .git DIRECTORY FOUND`, zero `GIT*` environment variables, and no backup archives in `/app`.
3. **Missing restored reports & provenance of `server/auth.ts`:** `find . -name "*.md"` listed only 4 markdown files; `ls -la server/` showed `server/auth.ts` and `server/auth.test.ts` timestamped `Dec 19 15:12` (whereas untouched baseline files are timestamped `Dec 19 15:08`).
4. **Historical lineage:** `docs/catalogue-migration.md:43`, `tests/firebase.emulator.test.ts:54,227`, and `PROJECT_REVIEW_REPORT.md:4` show references to an earlier applet/DB (`b8f43809`) and `magnificent-handbook-15wls`, proving this workspace is a remixed lineage.
5. **Firebase cloud verification blocked:** `~/.config/configstore/firebase-tools.json` contained no user or OAuth tokens; `gcloud` is absent; `firebase projects:list --json` returned HTTP 403 (`Firebase Management API` disabled in sandbox project `1025953952896`).

---

## 9. PASS / FAIL / NOT VERIFIED Classifications

| Verification Item | Status |
| --- | --- |
| Local config internal consistency (`gen-lang-client-0497592472` / `31fd0ead`) | **PASS** |
| Local config matches expected restored IDs (`magnificent-handbook-15wls` / `e58a6c6c`) | **FAIL** |
| Restored source docs (`RESTORED_BASELINE_AUDIT`, `FINAL_BUILD_ROADMAP`, `PHASE_0..1E`) present | **FAIL** |
| Local Git history / branches / remotes available for recovery | **FAIL** (no `.git`) |
| GitHub repository history accessible | **NOT VERIFIED** |
| Authenticated Firebase CLI access available | **FAIL** (no OAuth login) |
| Cloud existence of `magnificent-handbook-15wls` | **NOT VERIFIED** |
| Cloud existence of `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f` | **NOT VERIFIED** |
| Cloud billing status of `magnificent-handbook-15wls` | **NOT VERIFIED** |
| Stale test/doc database IDs (`tests/firebase.emulator.test.ts:54`, `docs/catalogue-migration.md:43`) | **FAIL** (reference `b8f43809`) |
| No files, configs, env vars, or cloud resources modified during audit | **PASS** |

---

## 10. Safest Next Steps

1. **In Firebase Console (as account owner `atya76650@gmail.com`):** Check directly at `https://console.firebase.google.com/` whether `magnificent-handbook-15wls` and `gen-lang-client-0497592472` both exist, which Firestore databases exist inside each (without deleting anything), and which project holds your active data and billing plan.
2. **In AI Studio / GitHub (outside this container):** Open your saved AI Studio projects list and any GitHub repository linked to the earlier Medical Zen app to locate the `magnificent-handbook-15wls` snapshot and the missing Phase 0–1E markdown reports.
3. **Preserve both workspaces before merging:** Do **not** overwrite either workspace. Once you confirm which Firebase project is your intended source of truth:
   - If you choose **this workspace** (`gen-lang-client-0497592472`): keep all active configs untouched, update the stale `b8f43809` constant in `tests/firebase.emulator.test.ts` (and doc comment), fix the 10 scanner TypeScript errors, install `functions/node_modules`, and verify against the live project.
   - If you recover the **older restored workspace** (`magnificent-handbook-15wls`): port forward only the verified improvements from this workspace (hardened `server/auth.ts` / `server.ts`, `src/lib/authFetch.ts`, landing/login UI, and ₹299/₹499 pricing) after comparing files line-by-line.

---

## Final Conclusion

**D. RESTORED WORKSPACE CANNOT CURRENTLY BE VERIFIED.**
