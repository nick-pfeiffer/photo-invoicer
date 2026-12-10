// Writes docs/sample-invoice.pdf from made-up data, using business.json (or the example).
//   npm run sample

const fs = require("fs");
const path = require("path");
const { buildInvoicePdf } = require("../lib/invoicePdf");

const sample = {
	client_company: "Oakmont Realty Group",
	contacts: ["Sam Ortiz", "Priya Raman"],
	location: "45 Elm Street",
	apartment: "3-C",
	date: "12/4/2026",
	invoice_number: "0042",
	po_number: null,
	job_label: null,
	items: [
		{ description: "Prep and paint complete apartment, walls and ceilings, two coats.", price: 2800 },
		{ description: "Furnish and install new baseboard in living room and hallway.", price: 650 },
		{ description: "Scrape and repaint kitchen cabinets, furnish and install new hardware.", price: 800 },
	],
	subtotal: 4250,
	tax: 366.56,
	total: 4616.56,
};

buildInvoicePdf(sample).then((pdf) => {
	const out = path.join(__dirname, "..", "docs", "sample-invoice.pdf");
	fs.mkdirSync(path.dirname(out), { recursive: true });
	fs.writeFileSync(out, pdf);
	console.log(`Wrote ${out}`);
});
