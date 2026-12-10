// Money checks for invoices read from handwriting.
//
// The AI can misread a digit, so we never trust a single number. The sheet gives
// several readings that must agree with each other:
//   - subtotal x tax rate = tax
//   - subtotal + tax      = total
//   - sum of item prices  = subtotal (when every item has a price)
// We pick the subtotal that the most readings support, and flag the invoice if the differences can't be reconciled

const business = require("./business");

const DEFAULT_TAX_RATE = Number(process.env.TAX_RATE || business.tax_rate);

// Work in integer cents to avoid floating point errors
function toCents(n) {
	if (n === null || n === undefined || n === "" || Number.isNaN(Number(n))) return null;
	return Math.round(Number(n) * 100);
}

function fromCents(c) {
	return c === null ? null : c / 100;
}

// Tax in cents, rounded half-up. rate is a percent (8.625)
function taxCents(subtotalCents, rate = DEFAULT_TAX_RATE) {
	// rate * 1000 is an integer for rates with up to 3 decimals (8.625 -> 8625)
	const rateMilli = Math.round(rate * 1000);
	return Math.floor((subtotalCents * rateMilli + 50000) / 100000);
}

const near = (a, b, tol = 1) => a !== null && b !== null && Math.abs(a - b) <= tol;

function formatMoney(n) {
	return Number(n)
		.toFixed(2)
		.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Reconcile the money amounts read from the sheet
 * @param {object} reading { items: [{price}], subtotal, tax, total } (dollars, may be null)
 * @param {object[]} [extraReadings] additional readings (e.g. from a focused re-read)
 * @returns {{ ok: boolean, subtotal, tax, total, notes: string[], problem: string|null }}
 */
function reconcile(reading, extraReadings = [], rate = DEFAULT_TAX_RATE) {
	const readings = [reading, ...extraReadings];
	const evidence = []; // { kind, value(cents) }

	for (const r of readings) {
		const s = toCents(r.subtotal);
		const t = toCents(r.tax);
		const T = toCents(r.total);
		const prices = (r.items || []).map((i) => toCents(i.price));
		const allPriced = prices.length > 0 && prices.every((p) => p !== null);
		evidence.push({
			s,
			t,
			T,
			itemsSum: allPriced ? prices.reduce((a, b) => a + b, 0) : null,
		});
	}

	// Candidate subtotals: anything a reading says or implies
	const candidates = new Set();
	for (const e of evidence) {
		if (e.s !== null) candidates.add(e.s);
		if (e.itemsSum !== null) candidates.add(e.itemsSum);
		if (e.T !== null && e.t !== null) candidates.add(e.T - e.t);
		if (e.T !== null) {
			// Solve s + tax(s) = T; check neighbours because of rounding.
			const approx = Math.round(e.T / (1 + rate / 100));
			for (let d = -2; d <= 2; d++) {
				const c = approx + d;
				if (near(c + taxCents(c, rate), e.T, 0)) candidates.add(c);
			}
		}
	}

	if (candidates.size === 0) {
		return {
			ok: false,
			subtotal: null,
			tax: null,
			total: null,
			notes: [],
			problem: "I couldn't find the subtotal or total on the sheet.",
		};
	}

	// Score each candidate by how many independent readings support it
	const scored = [...candidates].map((c) => {
		const ct = taxCents(c, rate);
		let support = 0;
		for (const e of evidence) {
			if (e.s === c) support++;
			if (e.itemsSum === c) support++;
			if (near(e.t, ct)) support++;
			if (near(e.T, c + ct)) support++;
		}
		return { c, support };
	});
	scored.sort((a, b) => b.support - a.support);
	const best = scored[0];
	const tied = scored.length > 1 && scored[1].support === best.support;

	const subtotal = best.c;
	const computedTax = taxCents(subtotal, rate);
	// Keep Dad's own tax figure when it is within a cent of ours (rounding style)
	const writtenTax = evidence[0].t;
	const tax = near(writtenTax, computedTax) ? writtenTax : computedTax;
	const total = subtotal + tax;

	const notes = [];
	const first = evidence[0];
	if (first.s !== null && first.s !== subtotal)
		notes.push(`Subtotal read as $${formatMoney(fromCents(first.s))}, corrected to $${formatMoney(fromCents(subtotal))} so the numbers add up.`);
	if (first.t !== null && !near(first.t, tax))
		notes.push(`Tax read as $${formatMoney(fromCents(first.t))}, corrected to $${formatMoney(fromCents(tax))}.`);
	if (first.T !== null && !near(first.T, total))
		notes.push(`Total read as $${formatMoney(fromCents(first.T))}, corrected to $${formatMoney(fromCents(total))}.`);
	if (first.itemsSum !== null && first.itemsSum !== subtotal)
		notes.push(`Item prices add up to $${formatMoney(fromCents(first.itemsSum))}, but the subtotal is $${formatMoney(fromCents(subtotal))}.`);

	// Confident only when at least two independent readings agree and nothing ties
	const ok = best.support >= 2 && !tied && !(first.itemsSum !== null && first.itemsSum !== subtotal);
	let problem = null;
	if (!ok) {
		if (first.itemsSum !== null && first.itemsSum !== subtotal) {
			problem = `The item prices add up to $${formatMoney(fromCents(first.itemsSum))} but the subtotal reads $${formatMoney(fromCents(subtotal))}.`;
		} else if (best.support < 2) {
			problem = `I couldn't double-check the numbers. I read a total of $${formatMoney(fromCents(total))}.`;
		} else {
			problem = `The numbers on the sheet don't add up. My best guess is a total of $${formatMoney(fromCents(total))}.`;
		}
	}

	return {
		ok,
		subtotal: fromCents(subtotal),
		tax: fromCents(tax),
		total: fromCents(total),
		notes,
		problem,
	};
}

module.exports = { reconcile, taxCents, toCents, fromCents, formatMoney, DEFAULT_TAX_RATE };
