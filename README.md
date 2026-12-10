# Photo Invoicer

Take a photo of a handwritten invoice sheet. Get back a typed invoice PDF.

I built this for my dad, who has a small contracting business. He writes up every job by hand, and he isn't going to switch to invoicing software. Now he takes a photo on his iPhone, and a few seconds later he has an invoice in his usual format, ready to send to the client.

Small project, vibecoded, and used by exactly 1 person :)

| The handwritten sheet | The invoice it made |
|---|---|
| <img src="docs/sample-sheet.jpg" alt="Handwritten sheet" width="380"> | <img src="docs/invoice-made.png" alt="Typed invoice" width="380"> |

(Made-up client and job. Note the shorthand "apt", "w/", "+" and "F/Install" is expanded. [PDF](docs/sample-output.pdf). An example with per-item prices:
[docs/sample-invoice.pdf](docs/sample-invoice.pdf).)

## How it works

1. **Photo.** The phone page shrinks the photo in the browser and uploads it
2. **Read.** Claude (`claude-sonnet-5-5`) reads the sheet and returns structured JSON: client, address, apartment, date, work items and dollar amounts. It knows the business's regular clients and handwriting shorthand ("F/I" means "Furnish and install").
3. **Check the math.** Make sure the costs line up, and flag it if not
4. **Confirm only when needed.** If anything is missing or the numbers don't work out, the page shows a short summary to check. Otherwise it goes straight to the PDF
5. **Fix if necessary.** If something's wrong, the user can interact with the agent. Claude applies the change and the PDF is rebuilt
6. **PDF.** PDFKit draws the invoice. Long jobs never shrink the text: the work box grows and continues onto extra pages
7. **Deliver.** The page shows the PDF with Share and Open buttons, and emails an archive copy

### Checking the numbers

The sheet usually holds several independent readings of the same subtotal:

- the subtotal as written
- the sum of the item prices (when every item has one)
- the total minus the tax
- the subtotal implied by the total alone (`subtotal + tax(subtotal) = total`)

`lib/money.js` works in integer cents, collects every candidate subtotal and picks the one the most readings agree on. One misread digit gets outvoted and corrected, with a note. If it can't get two readings to agree, it asks Claude for a focused second look at just the amounts. If that still doesn't settle it, the invoice is flagged for a person instead of guessed.

## Running it

Requires Node 20.6+ and an [Anthropic API key](https://console.anthropic.com).

```sh
npm install
cp .env.example .env                      # add your ANTHROPIC_API_KEY
cp business.example.json business.json    # your business details (gitignored)
npm run dev                               # http://localhost:3000
```

Other commands:

```sh
npm test                          # money and review checks (no API calls)
npm run try -- path/to/photo.jpg  # run one photo through the AI, write the PDF next to it
npm run sample                    # regenerate docs/sample-invoice.pdf
```

### Configuration

**`business.json`**: name, address, phone, email, optional logo, tax rate, time zone,
first invoice number, known clients (with the ways they're written), shorthand and any extra
reading rules. See `business.example.json`.

**Environment variables** (see `.env.example`):

| Variable | |
|---|---|
| `ANTHROPIC_API_KEY` | Required. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Invoice number counter in a free [Upstash](https://upstash.com) Redis database. Without them it uses a local file, which hosts like Heroku wipe. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `ARCHIVE_EMAIL_TO` | Email a copy of each invoice, using a Gmail [app password](https://support.google.com/accounts/answer/185833). Optional. |
| `ACCESS_PIN` | Optional PIN the page asks for once and remembers. |
| `CLAUDE_MODEL`, `TAX_RATE`, `FIRST_INVOICE_NUMBER`, `BUSINESS_CONFIG` | Optional overrides. |

### Deploying

Any Node host works. On Heroku, set the environment variables as config vars. `business.json` is gitignored, so either commit it in a private deploy copy or point `BUSINESS_CONFIG` at a file you provide.

## Layout

```
server.js              Express app: the page and /api
lib/routes.js          /api/read, /recheck, /correct, /finalize, /settings
lib/extract.js         Claude calls and JSON schemas
lib/money.js           cents math and reconciling the amounts
lib/invoicePdf.js      the PDF layout
lib/counter.js         invoice numbers (Upstash Redis or a local file)
lib/mailer.js          archive email
lib/business.js        loads business.json
public/index.html      the phone page (one file, no build step)
```

## License

MIT
