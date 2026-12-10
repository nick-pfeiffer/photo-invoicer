// Run one photo through the real AI and write the invoice PDF, without the phone page.
//   npm run try -- ~/Downloads/written_invoice.jpeg
// Uses the same steps as the server (read -> check numbers -> re-read if needed -> PDF),
// but does not use an invoice number from the counter or send email.

const fs = require("fs");
const path = require("path");
const { extractInvoice, recheckNumbers, MODEL } = require("../lib/extract");
const { reconcile } = require("../lib/money");
const { buildInvoicePdf } = require("../lib/invoicePdf");
const { review } = require("../lib/routes")._test;

async function main() {
	const file = process.argv[2];
	if (!file) throw new Error("Usage: npm run try -- path/to/photo.jpg");
	const ext = path.extname(file).toLowerCase();
	const mediaType = ext === ".png" ? "image/png" : "image/jpeg";
	const bytes = fs.readFileSync(file);
	if (bytes.length > 5 * 1024 * 1024) throw new Error("Photo is over 5 MB; the phone page shrinks photos, this script doesn't.");
	const image = bytes.toString("base64");

	console.log(`Reading ${path.basename(file)} with ${MODEL}...`);
	let t = Date.now();
	let reading = await extractInvoice(image, mediaType);
	console.log(`  took ${((Date.now() - t) / 1000).toFixed(1)}s`);
	console.log(JSON.stringify(reading, null, 2));

	let check = reconcile(reading);
	if (!check.ok && check.subtotal !== null) {
		console.log(`\nNumbers don't check out (${check.problem}). Re-reading the amounts...`);
		t = Date.now();
		const n = await recheckNumbers(image, mediaType, reading, check.problem);
		console.log(`  took ${((Date.now() - t) / 1000).toFixed(1)}s`, n);
		const second = { ...n, items: reading.items.map((it, i) => ({ ...it, price: n.item_prices[i] ?? it.price })) };
		const alone = reconcile(second);
		if (alone.ok) {
			reading = { ...reading, items: second.items };
			check = alone;
		} else {
			check = reconcile(reading, [second]);
		}
	}

	const { invoice, problems, notes } = review(reading, check);
	invoice.invoice_number = invoice.invoice_number || "TEST";
	console.log("\nProblems (phone would ask to check):", problems.length ? problems : "none");
	console.log("Notes:", notes.length ? notes : "none");
	console.log(`Subtotal $${invoice.subtotal}  Tax $${invoice.tax}  Total $${invoice.total}`);

	const out = file.replace(/\.[^.]+$/, "") + "-invoice.pdf";
	fs.writeFileSync(out, await buildInvoicePdf(invoice));
	console.log(`\nWrote ${out}`);
}

main().catch((err) => {
	console.error("\nFailed:", err.message);
	process.exit(1);
});
