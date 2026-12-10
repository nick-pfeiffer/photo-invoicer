const test = require("node:test");
const assert = require("node:assert");
const { review, moneyAfterCorrection } = require("../lib/routes")._test;
const { reconcile } = require("../lib/money");

const reading = {
	client_company: "Oakmont Realty Group",
	contacts: ["Sam Ortiz"],
	location: "45 Elm Street",
	apartment: "3-C",
	date: "12/4/2026",
	invoice_number: null,
	po_number: null,
	job_label: null,
	items: [{ description: "Paint complete apartment", price: null }],
	subtotal: 4250,
	tax: 366.56,
	total: 4616.56,
	uncertain: [{ field: "subtotal", note: "the 2 might be a 7" }],
};

test("a clean reading has no problems, and settled money doubts are dropped", () => {
	const { problems, notes } = review(reading, reconcile(reading));
	assert.deepStrictEqual(problems, []);
	assert.deepStrictEqual(notes, []);
});

test("missing client, address or items must be confirmed", () => {
	const r = { ...reading, client_company: null, location: null, items: [] };
	assert.strictEqual(review(r, reconcile(r)).problems.length, 3);
});

test("a missing date becomes today, with a note", () => {
	const r = { ...reading, date: null };
	const { invoice, notes } = review(r, reconcile(r));
	assert.ok(invoice.date);
	assert.match(notes[0], /No date/);
});

test("after a correction, the stated subtotal wins and tax/total follow", () => {
	const m = moneyAfterCorrection({ ...reading, subtotal: 5000, tax: 366.56, total: 4616.56 });
	assert.deepStrictEqual([m.subtotal, m.tax, m.total], [5000, 431.25, 5431.25]);
});
