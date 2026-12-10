// API for the photo -> typed invoice page (public/index.html).

const express = require("express");
const Anthropic = require("@anthropic-ai/sdk");
const { extractInvoice, recheckNumbers, applyCorrection } = require("./extract");
const { reconcile, taxCents, toCents, fromCents, DEFAULT_TAX_RATE } = require("./money");
const { buildInvoicePdf } = require("./invoicePdf");
const counter = require("./counter");
const { emailInvoiceCopy, invoiceFileName } = require("./mailer");
const business = require("./business");

const router = express.Router();
router.use(express.json({ limit: "15mb" }));

// Optional PIN so strangers who find the URL can't spend API credits or invoice numbers
const PIN = process.env.ACCESS_PIN;
router.use((req, res, next) => {
	if (!PIN || req.get("x-access-pin") === PIN) return next();
	res.status(401).json({ error: "pin", message: "Please enter the PIN." });
});

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function requireImage(body) {
	const { image, mediaType } = body;
	if (!image || !MEDIA_TYPES.includes(mediaType)) {
		const err = new Error("Please send a JPEG or PNG photo.");
		err.status = 400;
		throw err;
	}
	return { image, mediaType };
}

function today() {
	return new Date().toLocaleDateString("en-US", { timeZone: business.timezone });
}

/**
 * Turns a raw reading + money check into the invoice we'll print, plus
 * `problems` (must be confirmed before making the PDF) and `notes` (FYI)
 */
function review(reading, check) {
	const invoice = {
		client_company: reading.client_company,
		contacts: reading.contacts || [],
		location: reading.location,
		apartment: reading.apartment,
		date: reading.date,
		invoice_number: reading.invoice_number,
		po_number: reading.po_number,
		job_label: reading.job_label,
		items: reading.items || [],
		subtotal: check.subtotal,
		tax: check.tax,
		total: check.total,
	};
	const problems = [];
	const notes = [...check.notes];

	if (check.problem) problems.push(check.problem);
	if (!invoice.client_company) problems.push("I couldn't find the client's name.");
	if (!invoice.location) problems.push("I couldn't find the job address.");
	if (invoice.items.length === 0) problems.push("I couldn't find any work items.");
	if (!invoice.date) {
		invoice.date = today();
		notes.push(`No date on the sheet, so I used today (${invoice.date}).`);
	}
	const MONEY_FIELDS = /subtotal|tax|total|price/i;
	for (const u of reading.uncertain || []) {
		// When the amounts check out, doubts about reading them were resolved by the math
		if (check.ok && MONEY_FIELDS.test(u.field)) continue;
		notes.push(`Hard to read (${u.field}): ${u.note}`);
	}

	return { invoice, problems, notes, needsRecheck: !check.ok && check.subtotal !== null };
}

// After a correction, amounts the user stated win: recompute tax and total from the subtotal
function moneyAfterCorrection(inv) {
	const priced = inv.items.length > 0 && inv.items.every((i) => i.price !== null && i.price !== undefined);
	let s = toCents(inv.subtotal);
	if (s === null && priced) s = inv.items.reduce((a, i) => a + toCents(i.price), 0);
	if (s === null && toCents(inv.total) !== null) {
		return reconcile({ subtotal: null, tax: inv.tax, total: inv.total, items: [] });
	}
	if (s === null) return reconcile(inv);
	const t = taxCents(s, DEFAULT_TAX_RATE);
	const notes = [];
	let problem = null;
	if (priced) {
		const sum = inv.items.reduce((a, i) => a + toCents(i.price), 0);
		if (sum !== s) problem = `The item prices add up to $${fromCents(sum).toFixed(2)} but the subtotal is $${fromCents(s).toFixed(2)}.`;
	}
	return { ok: !problem, subtotal: fromCents(s), tax: fromCents(t), total: fromCents(s + t), notes, problem };
}

const wrap = (fn) => async (req, res) => {
	try {
		res.json(await fn(req.body || {}));
	} catch (err) {
		console.error(err);
		let message = err.message || "Something went wrong. Please try again.";
		let status = err.status && err.status < 500 ? err.status : 500;
		if (err instanceof Anthropic.APIConnectionTimeoutError) {
			message = "Reading the photo took too long. Please try again.";
		} else if (err instanceof Anthropic.RateLimitError) {
			message = "The AI is busy right now. Please wait a minute and try again.";
		} else if (err instanceof Anthropic.AuthenticationError) {
			message = "The AI key isn't set up correctly (ANTHROPIC_API_KEY).";
		} else if (err instanceof Anthropic.APIError) {
			message = "The AI service had a problem. Please try again.";
			status = 502;
		} else if (err instanceof Anthropic.AnthropicError) {
			message = "The AI isn't set up yet (ANTHROPIC_API_KEY is missing).";
		}
		res.status(status).json({ error: "failed", message });
	}
};

router.post(
	"/read",
	wrap(async (body) => {
		const { image, mediaType } = requireImage(body);
		const reading = await extractInvoice(image, mediaType);
		const result = review(reading, reconcile(reading));
		return { reading, ...result };
	})
);

router.post(
	"/recheck",
	wrap(async (body) => {
		const { image, mediaType } = requireImage(body);
		const { reading } = body;
		const first = reconcile(reading);
		const numbers = await recheckNumbers(image, mediaType, reading, first.problem);
		const second = {
			subtotal: numbers.subtotal,
			tax: numbers.tax,
			total: numbers.total,
			items: (reading.items || []).map((it, i) => ({ ...it, price: numbers.item_prices[i] ?? it.price })),
		};
		// Prefer the re-read when it checks out on its own; otherwise pool both readings
		const alone = reconcile(second);
		const base = alone.ok ? { ...reading, items: second.items } : reading;
		const check = alone.ok ? alone : reconcile(reading, [second]);
		const result = review(base, check);
		return { reading: base, ...result, needsRecheck: false };
	})
);

router.post(
	"/correct",
	wrap(async (body) => {
		const { invoice, instruction } = body;
		if (!invoice || !instruction || !String(instruction).trim()) {
			const err = new Error("Please say or type what's wrong.");
			err.status = 400;
			throw err;
		}
		const image = MEDIA_TYPES.includes(body.mediaType) ? body.image : null;
		const { invoice: fixed, reply } = await applyCorrection(image, body.mediaType, invoice, String(instruction).slice(0, 4000));
		const result = review({ ...fixed, uncertain: [] }, moneyAfterCorrection(fixed));
		return { reading: fixed, reply, ...result, needsRecheck: false };
	})
);

router.post(
	"/finalize",
	wrap(async (body) => {
		const inv = body.invoice;
		if (!inv || !Array.isArray(inv.items)) {
			const err = new Error("Missing invoice data.");
			err.status = 400;
			throw err;
		}
		// A number from the sheet (or from an earlier version of this invoice) is reused
		// otherwise reserve the next one.
		if (inv.invoice_number) await counter.noteUsedInvoiceNumber(inv.invoice_number);
		else inv.invoice_number = await counter.nextInvoiceNumber();

		const pdf = await buildInvoicePdf(inv);
		let emailed = false;
		let emailError = null;
		try {
			emailed = await emailInvoiceCopy(inv, pdf, { corrected: Boolean(body.corrected) });
		} catch (err) {
			console.error("Archive email failed:", err);
			emailError = "The invoice is ready, but the email copy didn't send.";
		}
		return {
			invoice: inv,
			fileName: invoiceFileName(inv),
			pdf: pdf.toString("base64"),
			emailed,
			emailError,
		};
	})
);

router.get(
	"/settings",
	wrap(async () => ({ nextInvoiceNumber: await counter.peekNextInvoiceNumber() }))
);

router.post(
	"/settings",
	wrap(async (body) => {
		await counter.setNextInvoiceNumber(body.nextInvoiceNumber);
		return { nextInvoiceNumber: await counter.peekNextInvoiceNumber() };
	})
);

module.exports = router;
module.exports._test = { review, moneyAfterCorrection };
