// The business the invoices are for: name, contact details, tax rate, known clients and handwriting shorthand.
//
// Reads business.json from the project root if it exists (gitignored for privacy), otherwise business.example.json. Set BUSINESS_CONFIG to use a file somewhere else.

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const file =
	process.env.BUSINESS_CONFIG ||
	[path.join(root, "business.json"), path.join(root, "business.example.json")].find((f) => fs.existsSync(f));

const config = JSON.parse(fs.readFileSync(file, "utf8"));

const business = {
	address: [],
	phone: "",
	email: "",
	logo: null,
	about: "a small contracting business",
	tax_rate: 0,
	timezone: "America/New_York",
	first_invoice_number: 1,
	clients: [],
	shorthand: [],
	extra_rules: [],
	...config,
	file,
};
if (!business.name) throw new Error(`${file} needs a "name".`);
if (business.logo) business.logo = path.resolve(path.dirname(file), business.logo);

module.exports = business;
