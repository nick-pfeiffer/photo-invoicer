// Sequential invoice numbers, stored in Upstash Redis (free tier) because hosts like Heroku wipe their disk on every restart
//
// Config: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, and FIRST_INVOICE_NUMBER

const fs = require("fs");
const path = require("path");

const KEY = "photo-invoicer:last_invoice_number";
const business = require("./business");

const FIRST = Number(process.env.FIRST_INVOICE_NUMBER || business.first_invoice_number);
const URL_ = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const LOCAL_FILE = path.join(__dirname, "..", "data", "counter.json");

async function redis(...command) {
	const res = await fetch(URL_, {
		method: "POST",
		headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
		body: JSON.stringify(command),
	});
	const body = await res.json();
	if (!res.ok || body.error) throw new Error(`Invoice counter error: ${body.error || res.status}`);
	return body.result;
}

function readLocal() {
	try {
		return JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8")).last;
	} catch {
		return FIRST - 1;
	}
}

function writeLocal(last) {
	fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
	fs.writeFileSync(LOCAL_FILE, JSON.stringify({ last }));
}

const pad = (n) => String(n).padStart(4, "0");

/** Reserve and return the next invoice number */
async function nextInvoiceNumber() {
	if (URL_ && TOKEN) {
		await redis("SET", KEY, String(FIRST - 1), "NX"); // seed once
		return pad(await redis("INCR", KEY));
	}
	console.warn("UPSTASH_REDIS_REST_URL not set: using a local counter file (fine for testing only).");
	const next = readLocal() + 1;
	writeLocal(next);
	return pad(next);
}

/** The number the next invoice will get, without reserving it */
async function peekNextInvoiceNumber() {
	if (URL_ && TOKEN) {
		const last = await redis("GET", KEY);
		return pad(last === null ? FIRST : Number(last) + 1);
	}
	return pad(readLocal() + 1);
}

/** Set the number the next invoice will get */
async function setNextInvoiceNumber(n) {
	const last = Number(n) - 1;
	if (!Number.isInteger(last) || last < 0) throw new Error("Invoice number must be a whole number.");
	if (URL_ && TOKEN) await redis("SET", KEY, String(last));
	else writeLocal(last);
}

/** Keep the counter ahead of a number written on the sheet, so it isn't reused */
async function noteUsedInvoiceNumber(n) {
	const used = parseInt(String(n).replace(/\D/g, ""), 10);
	if (!Number.isInteger(used)) return;
	const next = Number(await peekNextInvoiceNumber());
	if (used >= next) await setNextInvoiceNumber(used + 1);
}

module.exports = { nextInvoiceNumber, peekNextInvoiceNumber, setNextInvoiceNumber, noteUsedInvoiceNumber };
