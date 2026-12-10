// Reads a photo of a handwritten invoice sheet with Claude and returns
// structured invoice data. Also handles focused re-reads of the money amounts
// and spoken/typed corrections ("the apartment is 2-B, not 2-A").

const Anthropic = require("@anthropic-ai/sdk");
const business = require("./business");
const { DEFAULT_TAX_RATE } = require("./money");

const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

const client = new Anthropic({ timeout: 27_000, maxRetries: 0 });

const nullable = (schema) => ({ anyOf: [schema, { type: "null" }] });

const INVOICE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: [
		"client_company",
		"contacts",
		"location",
		"apartment",
		"date",
		"invoice_number",
		"po_number",
		"job_label",
		"items",
		"subtotal",
		"tax",
		"total",
		"uncertain",
	],
	properties: {
		client_company: nullable({ type: "string" }),
		contacts: { type: "array", items: { type: "string" } },
		location: nullable({ type: "string" }),
		apartment: nullable({ type: "string" }),
		date: nullable({ type: "string" }),
		invoice_number: nullable({ type: "string" }),
		po_number: nullable({ type: "string" }),
		job_label: nullable({ type: "string" }),
		items: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["description", "price"],
				properties: {
					description: { type: "string" },
					price: nullable({ type: "number" }),
				},
			},
		},
		subtotal: nullable({ type: "number" }),
		tax: nullable({ type: "number" }),
		total: nullable({ type: "number" }),
		uncertain: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["field", "note"],
				properties: {
					field: { type: "string" },
					note: { type: "string" },
				},
			},
		},
	},
};

const NUMBERS_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["item_prices", "subtotal", "tax", "total"],
	properties: {
		item_prices: { type: "array", items: nullable({ type: "number" }) },
		subtotal: nullable({ type: "number" }),
		tax: nullable({ type: "number" }),
		total: nullable({ type: "number" }),
	},
};

const CORRECTION_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["invoice", "reply"],
	properties: {
		invoice: INVOICE_SCHEMA,
		reply: { type: "string" },
	},
};

const TAX = `${DEFAULT_TAX_RATE}%`;

function knownClientsText() {
	if (business.clients.length === 0) return "(none listed)";
	return business.clients
		.map((c) => {
			const aka = c.written_as?.length ? ` (often written as: ${c.written_as.join(", ")})` : "";
			const contacts = c.contacts?.length ? `. Contacts: ${c.contacts.join(", ")}` : "";
			return `- ${c.company}${aka}${contacts}`;
		})
		.join("\n");
}

function shorthandText() {
	return business.shorthand.map((s) => `"${s.written}" = "${s.means}"`).join(", ");
}

function systemPrompt() {
	const today = new Date().toLocaleDateString("en-US", { timeZone: business.timezone });
	return `You turn photos of handwritten invoice sheets into data for typed invoices.

The sheets are written by the owner of ${business.name}, ${business.about}.
The typed invoice goes straight to the client, so it must be accurate and professional.

How the sheets are usually laid out:
- Date near the top (written like 12-4-26, meaning month-day-year).
- Client company and contact names, usually top right.
- Job address, then apartment or unit number.
- One line or short paragraph per task. A task may wrap onto the next line.
- Sometimes a price per task, then subtotal, tax ${TAX} and total at the bottom.
- Sometimes an invoice number, a P.O. number, or a job label such as "3 yr standard".

Known clients. Use the exact company and contact spelling below when the sheet refers to one of them:
${knownClientsText()}

Rules for the fields:
- Ignore anything crossed out or scribbled over.
- date: format M/D/YYYY (12-4-26 -> 12/4/2026). If no date is written, use null.
- location: street address with the street name spelled correctly (e.g. "45 Elm Street").
- apartment: just the apartment, as written (e.g. "2-A"). null if none.
- contacts: the people's names under the company, spelled correctly. Empty array if none.
- invoice_number, po_number, job_label: only if written on the sheet, otherwise null. Never invent them.
- items: one entry per task, in order. Rewrite each as a clean, professional line in
  sentence case: fix spelling, expand shorthand, and join lines that belong to the same task.
  Do not add work that isn't written, and do not drop any.${
		business.shorthand.length ? `\n  Common shorthand: ${shorthandText()}.` : ""
	}${business.extra_rules.map((r) => `\n  ${r}`).join("")}
- price: the dollar amount written next to that task, or null.
- subtotal, tax, total: the dollar amounts written at the bottom, exactly as written,
  even if they don't add up. Read every digit carefully; do not do the math yourself
  and "fix" them. Use null for any that are missing.
- uncertain: list anything you had to guess (a hard-to-read word, digit or name), with a short note.
  Leave it empty when everything is clear.

Today's date is ${today}.`;
}

function imageBlock(imageBase64, mediaType) {
	return { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } };
}

async function callJson({ messages, schema, effort = "medium" }) {
	const response = await client.beta.messages.create({
		model: MODEL,
		max_tokens: 16000,
		betas: ["server-side-fallback-2026-07-01"],
		fallbacks: "default",
		system: systemPrompt(),
		output_config: { effort, format: { type: "json_schema", schema } },
		messages,
	});

	if (response.stop_reason === "refusal") {
		throw new Error("The AI declined to read this photo. Please try another photo.");
	}
	if (response.stop_reason === "max_tokens") {
		throw new Error("The AI's answer was cut off. Please try again.");
	}
	const text = response.content
		.filter((b) => b.type === "text")
		.map((b) => b.text)
		.join("");
	return JSON.parse(text);
}

/** Read the whole sheet */
async function extractInvoice(imageBase64, mediaType) {
	return callJson({
		schema: INVOICE_SCHEMA,
		messages: [
			{
				role: "user",
				content: [
					imageBlock(imageBase64, mediaType),
					{ type: "text", text: "Read this handwritten invoice sheet." },
				],
			},
		],
	});
}

/** Second, focused read of just the dollar amounts, used when the first read doesn't add up */
async function recheckNumbers(imageBase64, mediaType, reading, problem) {
	const prev = {
		item_prices: (reading.items || []).map((i) => i.price),
		subtotal: reading.subtotal,
		tax: reading.tax,
		total: reading.total,
	};
	return callJson({
		schema: NUMBERS_SCHEMA,
		effort: "high",
		messages: [
			{
				role: "user",
				content: [
					imageBlock(imageBase64, mediaType),
					{
						type: "text",
						text: `A first reading of the dollar amounts on this sheet was:
${JSON.stringify(prev)}
They don't check out: ${problem}
Tax is ${TAX} of the subtotal, and total = subtotal + tax.

Look again at only the dollar amounts, digit by digit. Handwritten 1/7, 3/8, 5/6, 0/6 and
4/9 are easy to confuse. Report what is actually written, in the same order as before
(item_prices has one entry per task, null where no price is written).`,
					},
				],
			},
		],
	});
}

/** Apply a correction the user spoke or typed. Returns { invoice, reply } */
async function applyCorrection(imageBase64, mediaType, invoice, instruction) {
	const content = [];
	if (imageBase64) content.push(imageBlock(imageBase64, mediaType));
	content.push({
		type: "text",
		text: `Here is the invoice data that was read from ${imageBase64 ? "this" : "the"} sheet:
${JSON.stringify(invoice)}

The business owner looked at the typed invoice and said this is wrong (it may be dictated
speech, so expect run-on sentences and sound-alike words):
"""${instruction}"""

Return the full corrected invoice data, changing only what they asked for. Money amounts
they state are authoritative: if they give a new subtotal or total, set the related amounts
consistently (tax is ${TAX} of the subtotal). Then write "reply": one short, plain sentence
telling them what you changed, or asking them to say it again if you couldn't tell what they meant.`,
	});
	return callJson({ schema: CORRECTION_SCHEMA, messages: [{ role: "user", content }] });
}

module.exports = { extractInvoice, recheckNumbers, applyCorrection, MODEL };
