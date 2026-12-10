// Emails a copy of each finished invoice, so the inbox doubles as the archive

const nodemailer = require("nodemailer");
const { formatMoney } = require("./money");
const business = require("./business");

const USER = process.env.GMAIL_USER;
const PASS = process.env.GMAIL_APP_PASSWORD;
const TO = process.env.ARCHIVE_EMAIL_TO || USER;

const transporter = USER && PASS ? nodemailer.createTransport({ service: "gmail", auth: { user: USER, pass: PASS } }) : null;

function invoiceFileName(inv) {
	const where = [inv.location, inv.apartment].filter(Boolean).join(" ");
	return `Invoice # ${inv.invoice_number} ${where || inv.client_company || ""}`.trim().replace(/[\/\\:*?"<>|]/g, "-") + ".pdf";
}

/** Returns true if sent, false if email isn't configured */
async function emailInvoiceCopy(inv, pdfBuffer, { corrected = false } = {}) {
	if (!transporter) {
		console.warn("GMAIL_USER / GMAIL_APP_PASSWORD not set: skipping the archive email.");
		return false;
	}
	const where = [inv.location, inv.apartment && `Apt. ${inv.apartment}`].filter(Boolean).join(", ");
	const subject = `${corrected ? "CORRECTED " : ""}Invoice #${inv.invoice_number} – ${inv.client_company || "Client"} – ${where}`;
	await transporter.sendMail({
		from: `${JSON.stringify(business.name + " Invoices")} <${USER}>`,
		to: TO,
		subject,
		text: [
			corrected ? "This corrected invoice replaces the earlier copy with the same number." : "",
			`Client: ${inv.client_company || ""}`,
			`Location: ${where}`,
			`Date: ${inv.date || ""}`,
			`Total: $${formatMoney(inv.total)}`,
			"",
			"The invoice PDF is attached.",
		]
			.filter((l, i) => l || i > 0)
			.join("\n"),
		attachments: [{ filename: invoiceFileName(inv), content: pdfBuffer, contentType: "application/pdf" }],
	});
	return true;
}

module.exports = { emailInvoiceCopy, invoiceFileName };
