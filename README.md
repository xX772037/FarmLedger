# FarmLedger

One stop shop for all farming and ranching records.

FarmLedger keeps a farm's or ranch's records in one place, for people moving off paper. The shared core is built: set up your farm, keep land, contacts, supplies, reminders, money and notes, and keep everything on your phone or computer, with or without signal. The herd and crop records are next.

## What's in the core

- **Operations:** one person can keep several farms or ranches (a family partnership, say), each with its own records, and switch between them. Every record belongs to one operation.
- **Farm profile, people and roles:** owner, worker (enters records, doesn't see money), viewer (read only, for a vet, agronomist, lender or landlord). Roles are saved now and take effect once cloud sign-in arrives; until then the device's user is the owner.
- **Land:** fields, pastures and hay ground, owned or rented. Herd and crop records point at these.
- **Contacts:** buyers, sale barns, vets, landlords, suppliers.
- **Supplies:** vaccines, medicine, chemicals, seed, fertilizer and feed, with the label details that matter (meat and milk withdrawal for animal products; re-entry interval, pre-harvest interval and EPA number for chemicals). Stock in and out with lot numbers; on hand is worked out, never typed.
- **Money:** one ledger for the whole operation (calf sales and grain sales together), with year totals by category. Owners only.
- **Reminders:** anything due shows on the home screen's Today list, overdue first.
- **Notes and photos** on any record. Photos are shrunk before saving.
- **Print** any list with the farm's name and the date on top.
- **Works offline:** records are saved on the device (IndexedDB), and after the first visit the app opens with no signal.
- **Backup file:** download everything (every operation) in one file and restore it on another device, including straight from the setup screen on a new phone.
- **Format versions:** stored records carry a data version. When the shape changes, `src/core/migrate.js` upgrades the device, and old backup files, step by step on start-up.
- **Ready for cloud accounts:** every record has an id and a version, and every change is logged, so cloud sign-in and backup can plug in (`src/core/account.js`) once a provider is chosen. Until then there is no sign-in and no password.

### Decisions made

| Question | Decision |
| --- | --- |
| Accounts and cloud sign-in | Decided later. The slot is ready in `account.js`. |
| Animals | Cattle first. Each animal stores its species, so others can be added without changing saved records. |
| Several operations | Yes, with a switcher. |
| Money | One shared ledger. Workers and viewers don't see it. |

## How the code is laid out

| Path | What it is |
| --- | --- |
| `src/core/` | Shared by everything (see below) |
| `src/modules/herd/` | Herd management (built on `Ranch-working`): cattle, weights, treatments, sales. |
| `src/modules/crops/` | Crop management (built on `Farm-working`): fields, applications, harvest, sales. |
| `src/app.js` | Screens: setup, home ("Today"), More, the shared record screens, Farm, People, Backup, and each module's screen |
| `sw.js` | Offline support. Every file the app loads must be listed here; a test checks it. |

| Core file | What it does |
| --- | --- |
| `db.js`, `store.js` | Saving records. `scope(store, opId)` is the store seen from one operation. |
| `migrate.js` | Data versions and upgrade steps |
| `farm.js` | Operations, the farm profile, people and roles |
| `permissions.js` | `can(role, action)`: who may view, edit, see money, manage people and settings |
| `schema.js` | Describe a kind of record as a list of fields; get tidying and checking from it |
| `entities.js` | The shared record kinds: land, contacts, supplies, stock, money, reminders, notes |
| `links.js` | Records that point at each other (a note on a field, a treatment on an animal) |
| `money.js`, `inventory.js`, `reminders.js`, `dates.js` | Cents and year totals; on hand and lots; the Today list; plain local dates |
| `ui.js` | Forms drawn from a field list, record lists, two-tap delete, notes-and-photos panel, print button |
| `backup.js`, `account.js`, `modules.js` | Backup files, the cloud-account slot, module slots |

## The herd module (cattle)

Built on `Ranch-working`, in `src/modules/herd/` (`herd.js` is the logic, `index.js` the screens). It adds:

- **Cattle** — add, weigh and track each head; a head-count home grouped by pasture. Every animal stores `species: 'cattle'`, so sheep, goats or hogs can come later without changing saved records.
- **Treatments** — pick a medicine from the shared **Supplies**, and the module takes it out of stock and, when the label has a meat-withdrawal time, sets a **reminder** for the day the animal can ship. Those animals show on **Today** ("do not ship").
- **Sales** — record a sale and it writes one **"Cattle sales"** entry into the shared **money** ledger, tagged back to the animal, and marks the animal sold.
- **Supply catalog** — a starter list of common cattle products grouped in three sections: **vaccines** (clostridial, respiratory, reproductive, scours, pinkeye), **dewormers & parasite control** (pour-ons, injectables, drenches), and **antibiotics & medicines**. Tap **Add** to drop one into Supplies with its kind and a suggested withdrawal (confirm against the label), ready for treatments to use.
- **Herd health / symptom checker** — pick the signs you see and get a **ranked list of possible conditions** (never a single diagnosis), with red flags shown first and a "consult a veterinarian" warning on every screen. Condition details show signs, look-alikes, first-line treatment (doses shown only where the data gives one), supportive care, prevention, withdrawal notes, evidence and source links. **Log a treatment** from a condition runs the normal herd path (takes the drug from Supplies, sets the do-not-ship withdrawal reminder, records it on the animal). Plus a normal-vitals / calf-dehydration reference and a symptom-cluster triage view. All offline, from an embedded data file; medical content is used verbatim and never invented.
- **Notes and photos** on any animal, via the shared panel.

## Robustness round 2

- **Automatic snapshots** — before any destructive action (backup restore, deleting an operation, an animal or a planting) the app saves a full on-device snapshot. The newest few are kept under **More ▸ Snapshots** and restore with one tap (two-tap confirm). A failed restore rolls back automatically. Snapshots live in a separate store a restore can't wipe, and never leave the device.
- **Quarantine on load** — at startup every record is validated; any that fail are **hidden** from your lists (so one bad record can't blank a screen) and listed under **More ▸ Needs review** with what's wrong and a delete option.
- **Backup reminder** — the Today screen nudges you if there's been no backup in 30 days; downloading a backup records the date and keeps a recent copy as a snapshot.
- **On-device error log** — **More ▸ Error log** keeps the last ~20 problems (date, screen, message), local only. A storage-almost-full warning appears on the Backup screen.
- **Version in About** — shows the running version for bug reports.
- **Fuzz tests** — a fast property test fires random valid/invalid inputs through the save paths and asserts no crash, no negative stock, positive money amounts, and schema-valid records on reload.

## Hardening (stress-test fixes)

From an independent stress test:

- **One bad record can't blank a screen** — the Money list guards missing fields, and `render()` has an error boundary that shows a message for that screen instead of leaving the app stuck.
- **No double-submit** — a form locks on first submit (button disabled) and a fast second click is dropped, so one tap = one treatment / sale / application; it re-enables as soon as you edit to retry.
- **Stock can't go negative** — a treatment, application or stock-out above what's on hand is refused ("Only X on hand").
- **Safer restore** — a backup is validated field-by-field and rejected if damaged; a restore that fails part-way rolls back to your previous records.
- **Photo size limit** (reject over 10 MB before decoding) and a **Content-Security-Policy** meta tag.
- **Banamine milk withdrawal** filled in (2 days, UW-Extension); EPA numbers for catalog chemicals left blank where not verifiable.

## Safety and legal records (audit fixes)

An independent audit (food safety + South Dakota law) drove these:

- **Milk withdrawals** — a treatment now sets a separate "do not sell milk" reminder alongside the meat "do not ship" one, whenever the product has a milk withdrawal.
- **Restricted drugs** — catalog items can carry warnings shown on the catalog, the treatment form and the log-treatment screen. Baytril 100 is flagged Rx-only / extra-label prohibited; Meloxicam as not-FDA-approved (FARAD withdrawal, not label).
- **Reportable diseases** — a pointer to the SD Animal Industry Board on the herd and symptom-checker screens; a reportable condition (e.g. anaplasmosis) shows a report-now banner before treatment.
- **Vet warning + About/disclaimer** — a "consult a veterinarian" line on the herd home and treatment form, and an About & disclaimer screen (More ▸ About) covering on-device storage, catalog values being label-unverified, and record-keeping responsibility.
- **Pesticide records (ARSD 12:56:07:01)** — the crop application form now captures target pest and applicator (required), auto rate-per-acre (editable), optional weather, and pulls the product's EPA number onto the record; a "keep 3 years" note and an RUP flag (e.g. Atrazine, confirm on label).

Values that could not be verified against a current label are shown as "Check label" rather than guessed. Medical/label content is used verbatim and never invented.

## The crops module (fields)

Built on `Farm-working`, in `src/modules/crops/` (`crops.js` is the logic, `index.js` the screens). It adds:

- **Plantings** — a crop on a field for a year, pointing at the shared **Land**; a home with acres by crop and a count of what's growing.
- **Applications** — pick seed, fertilizer or a chemical from the shared **Supplies**; the module takes it out of stock and, from a chemical's label, sets a **re-entry** reminder (stay out of the field) and a **pre-harvest** reminder (earliest harvest date). Fields still in re-entry show on **Today** ("stay out").
- **Harvest** — record yield and the module marks the planting harvested.
- **Sales** — write one **"Grain and crop sales"** or **"Hay sales"** entry into the shared **money** ledger, tagged back to the planting.
- **Input catalog** — a starter list of common crop inputs in three sections: **chemicals** (herbicides, fungicides, insecticides) with their re-entry time pre-filled, **seed**, and **fertilizer**. Tap **Add** to drop one into Supplies; a chemical brings its re-entry so applications can set the "stay out" reminder.
- **Notes and photos** on any planting, via the shared panel.

The herd and crop work each stay inside their own folder, so the two branches never edit the same files. A module registers itself with `registerModule()` and gets a menu entry, a card on the home screen, and (optionally) items in the Today list. Its screen gets `ctx`: the current operation's store, the farm, the role and `can()`, `navigate()` and the `ui` helpers. The top of `src/core/modules.js` explains it. Until it has a screen it shows as "coming soon".

## Run it

You need [Node.js](https://nodejs.org) 22 or later.

```sh
npm install
npm start          # serves the site at http://localhost:8080/
```

## Tests

```sh
npm test           # unit tests (Node's built-in test runner, test/*.test.js)
npm run test:e2e   # browser tests (Playwright, test/e2e/)
```

The first time you run the browser tests on a computer, install the browser once with `npx playwright install chromium`.

Every push and pull request, on every branch, runs both on GitHub:

| Check | Workflow | What it runs |
| --- | --- | --- |
| `unit` | `.github/workflows/unit.yml` | `npm test` |
| `e2e` | `.github/workflows/e2e.yml` | `npm run test:e2e`; uploads the Playwright report when a test fails |

Both must pass before a pull request is merged into `main`.

## Branches

| Branch | For |
| --- | --- |
| `main` | What's live. Changed only by merging a pull request. |
| `Farm-working` | Farming (crops and fields) work in progress, in `src/modules/crops/` |
| `Ranch-working` | Ranching (herd) work in progress, in `src/modules/herd/` |

Shared changes (the core in `src/core/`, the screens in `src/app.js`) go on their own short-lived branch and into `main` first, then both working branches are updated from `main`.

Work on `Farm-working` or `Ranch-working`, open a pull request into `main`, and merge it once `unit` and `e2e` are green.

## Publishing

Every push to `main` publishes the site to GitHub Pages (`.github/workflows/static.yml`). The site is the repository root, with `index.html` at the top level and no build step. The workflow can also be run by hand from the Actions tab.

## Updates and security

- Dependabot checks npm packages and GitHub Actions weekly (`.github/dependabot.yml`). It stays on `actions/upload-artifact` v4.
- To report a security problem, see [SECURITY.md](SECURITY.md).
- Don't put real farm or ranch records (names, locations, animal IDs, prices) in issues, pull requests, tests or screenshots.

## License

MIT. See [LICENSE](LICENSE). Anyone may use, copy, change and share the code, including in paid products, as long as the copyright and license notice stay with it. It comes with no warranty.
