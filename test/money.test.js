const test = require("node:test");
const assert = require("node:assert");
const { reconcile, taxCents } = require("../lib/money");

const RATE = 8.625;
// Subtotal 4,250.00 -> tax 366.56 -> total 4,616.56
const good = { subtotal: 4250, tax: 366.56, total: 4616.56, items: [] };

test("tax is rounded half-up in cents", () => {
	assert.strictEqual(taxCents(425000, RATE), 36656);
	assert.strictEqual(taxCents(100000, RATE), 8625);
	assert.strictEqual(taxCents(0, RATE), 0);
});

test("numbers that add up are accepted as written", () => {
	const r = reconcile(good, [], RATE);
	assert.strictEqual(r.ok, true);
	assert.deepStrictEqual([r.subtotal, r.tax, r.total], [4250, 366.56, 4616.56]);
	assert.deepStrictEqual(r.notes, []);
});

for (const [field, wrong] of [
	["subtotal", 4260],
	["tax", 386.56],
	["total", 4616.86],
]) {
	test(`one misread ${field} is outvoted by the other two`, () => {
		const r = reconcile({ ...good, [field]: wrong }, [], RATE);
		assert.strictEqual(r.ok, true);
		assert.deepStrictEqual([r.subtotal, r.tax, r.total], [4250, 366.56, 4616.56]);
		assert.strictEqual(r.notes.length, 1);
	});
}

test("two misreads are flagged instead of guessed", () => {
	const r = reconcile({ ...good, subtotal: 4260, total: 4716.56 }, [], RATE);
	assert.strictEqual(r.ok, false);
	assert.ok(r.problem);
});

test("only a total still gives the subtotal, but isn't double-checked", () => {
	const r = reconcile({ subtotal: null, tax: null, total: 4616.56, items: [] }, [], RATE);
	assert.strictEqual(r.subtotal, 4250);
	assert.strictEqual(r.ok, false);
});

test("item prices count as another reading of the subtotal", () => {
	const items = [{ price: 3000 }, { price: 1250 }];
	assert.strictEqual(reconcile({ ...good, items }, [], RATE).ok, true);
	// A misread subtotal is fixed by the item prices plus the total.
	const r = reconcile({ ...good, subtotal: 4850, tax: null, items }, [], RATE);
	assert.strictEqual(r.ok, true);
	assert.strictEqual(r.subtotal, 4250);
});

test("item prices that don't match the subtotal are flagged", () => {
	const r = reconcile({ ...good, items: [{ price: 3000 }, { price: 1200 }] }, [], RATE);
	assert.strictEqual(r.ok, false);
	assert.match(r.problem, /item prices add up/);
});

test("a second reading can settle a disagreement", () => {
	const first = { ...good, subtotal: 4260, total: 4716.56 };
	const r = reconcile(first, [good], RATE);
	assert.strictEqual(r.ok, true);
	assert.strictEqual(r.subtotal, 4250);
});

test("no amounts at all is a problem", () => {
	const r = reconcile({ subtotal: null, tax: null, total: null, items: [] }, [], RATE);
	assert.strictEqual(r.ok, false);
	assert.strictEqual(r.subtotal, null);
});
