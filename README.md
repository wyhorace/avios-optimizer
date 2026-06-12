# Avios or cashback? — Card value optimiser

Interactive comparison of seven UK cards (BA Amex free & Premium Plus, Barclaycard Avios free & Plus, plus 1% / 1.5% / 2% cashback debit cards with editable monthly caps) against your own annual spending, redemption cabin and party size, using London ⇄ Hong Kong return fares and June-2026 voucher rules.

## Run locally

```bash
npm install
npm run dev
```

## Deploy to Vercel

Option A — CLI:

```bash
npm i -g vercel
vercel        # follow the prompts; defaults are fine
vercel --prod # promote to production
```

Option B — Git import: push this folder to a GitHub/GitLab repo, then in Vercel choose **Add New → Project → Import**. Vercel auto-detects Vite (build command `npm run build`, output directory `dist`). No environment variables needed.

## Notes

- Card terms (voucher thresholds, fees, validity) were checked June 2026 — re-verify before relying on them.
- Cashback cap defaults are illustrative; edit them in the UI.
- Not financial advice.
# avios-optimizer
