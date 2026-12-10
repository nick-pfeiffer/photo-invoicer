// Builds the invoice PDF in memory.

const PDFDocument = require("pdfkit");
const { formatMoney, DEFAULT_TAX_RATE } = require("./money");
const COMPANY = require("./business");

const MARGIN = 50;
const RIGHT_COL = 370; // x where the client block starts
const BOX_WIDTH = 450;
const BOX_MIN_HEIGHT = 250;
const BOX_PAD_X = 25;
const BULLET_INDENT = 14;
const PRICE_COL_WIDTH = 80;
const ITEM_FONT = 14;
const ITEM_GAP = 8;
const TOTALS_BLOCK_HEIGHT = 140; // totals + footer lines

/**
 * @param {object} inv
 *   client_company, contacts[], location, apartment, date, invoice_number,
 *   po_number, job_label, items[{description, price}], subtotal, tax, total
 * @returns {Promise<Buffer>}
 */
function buildInvoicePdf(inv, { taxRate = DEFAULT_TAX_RATE } = {}) {
	return new Promise((resolve, reject) => {
		const doc = new PDFDocument({ font: "Times-Roman", margin: MARGIN, size: "LETTER" });
		const chunks = [];
		doc.on("data", (c) => chunks.push(c));
		doc.on("end", () => resolve(Buffer.concat(chunks)));
		doc.on("error", reject);

		drawHeader(doc, inv);
		drawItems(doc, inv);
		drawTotals(doc, inv, taxRate);
		doc.end();
	});
}

function drawHeader(doc, inv) {
	doc.fontSize(20).fillColor("black").font("Times-Bold");
	const titleWidth = doc.widthOfString(COMPANY.name);
	doc.text(COMPANY.name, MARGIN, MARGIN, { underline: true, width: titleWidth + 2 });
	if (COMPANY.logo) doc.image(COMPANY.logo, MARGIN + titleWidth + 4, MARGIN - 14, { fit: [32, 32] });
	doc.font("Times-Roman").fontSize(12);

	const lineH = 16;
	const top = MARGIN + 42;

	// Left column: company contact info
	const left = [...COMPANY.address, COMPANY.phone].filter(Boolean);
	left.forEach((t, i) => doc.text(t, MARGIN, top + i * lineH, { lineBreak: false }));
	if (COMPANY.email) {
		doc.fillColor("#1155CC").text(COMPANY.email, MARGIN, top + left.length * lineH, {
			underline: true,
			link: `mailto:${COMPANY.email}`,
			width: doc.widthOfString(COMPANY.email) + 2,
		});
		doc.fillColor("black");
	}
	const leftBottom = top + (left.length + (COMPANY.email ? 1 : 0)) * lineH;

	// Right column: client block
	const labelW = doc.widthOfString("Client: ");
	const right = [];
	right.push(["Client: ", inv.client_company || ""]);
	for (const c of inv.contacts || []) right.push(["", c]);
	if (inv.location) right.push(["Loc: ", inv.location]);
	if (inv.apartment) right.push(["Apt. ", inv.apartment]);
	const width = 612 - MARGIN - RIGHT_COL - labelW;
	let y = top;
	for (const [label, value] of right) {
		if (label) doc.text(label, RIGHT_COL, y, { lineBreak: false });
		doc.text(value, RIGHT_COL + labelW, y, { width });
		y = Math.max(y + lineH, doc.y);
	}

	// Date / invoice # (left) and P.O. # (right)
	const metaTop = Math.max(leftBottom + lineH, y + 10);
	doc.text(`Date: ${inv.date || ""}`, MARGIN, metaTop, { lineBreak: false });
	doc.text(`Invoice # ${inv.invoice_number || ""}`, MARGIN, metaTop + lineH, { lineBreak: false });
	if (inv.po_number) {
		doc.text(`P.O. # ${inv.po_number}`, RIGHT_COL, metaTop, { lineBreak: false });
	}
	doc.y = metaTop + 2 * lineH + 30;
}

// Splits the bullet list into box segments, one per page
function drawItems(doc, inv) {
	const items = inv.items || [];
	const hasPrices = items.some((i) => i.price !== null && i.price !== undefined && i.price !== "");
	const boxX = (doc.page.width - BOX_WIDTH) / 2;
	const textX = boxX + BOX_PAD_X + BULLET_INDENT;
	const textW = BOX_WIDTH - BOX_PAD_X * 2 - BULLET_INDENT - (hasPrices ? PRICE_COL_WIDTH : 0);
	const pageBottom = doc.page.height - MARGIN;

	doc.fontSize(ITEM_FONT);
	const heights = items.map((it) => doc.heightOfString(it.description, { width: textW }));
	const jobLabelH = inv.job_label ? doc.heightOfString(inv.job_label, { width: BOX_WIDTH - 2 * BOX_PAD_X }) + 10 : 0;

	let first = true;
	let i = 0;
	do {
		const boxTop = doc.y;
		// Header row ("Invoice")
		doc.fontSize(14);
		const header = first ? "Invoice" : "Invoice (continued)";
		doc.text(header, boxX, boxTop + 8, { width: BOX_WIDTH, align: "center" });
		const headerBottom = boxTop + 30;
		doc.moveTo(boxX, headerBottom).lineTo(boxX + BOX_WIDTH, headerBottom).stroke();

		let y = headerBottom + 12;
		if (first && inv.job_label) {
			doc.fontSize(ITEM_FONT).text(inv.job_label, boxX, y, { width: BOX_WIDTH, align: "center" });
			y += jobLabelH;
		}

		// How far down this page's box may go. On the last page, leave room for totals
		const remainingH = heights.slice(i).reduce((a, h) => a + h + ITEM_GAP, 0);
		const fitsWithTotals = y + remainingH + 20 <= pageBottom - TOTALS_BLOCK_HEIGHT;
		const limit = fitsWithTotals ? pageBottom - TOTALS_BLOCK_HEIGHT : pageBottom - 10;

		doc.fontSize(ITEM_FONT);
		while (i < items.length && (y + heights[i] <= limit || y === headerBottom + 12)) {
			const it = items[i];
			doc.text("•", boxX + BOX_PAD_X, y, { lineBreak: false });
			doc.text(it.description, textX, y, { width: textW });
			if (hasPrices && it.price !== null && it.price !== undefined && it.price !== "") {
				// Price aligns with the last line of the description, as in the examples
				const lastLineY = y + heights[i] - doc.currentLineHeight(true);
				doc.text(`$${formatMoney(it.price)}`, boxX + BOX_WIDTH - BOX_PAD_X - PRICE_COL_WIDTH, lastLineY, {
					width: PRICE_COL_WIDTH,
					align: "right",
				});
			}
			y += heights[i] + ITEM_GAP;
			i++;
		}

		const done = i >= items.length;
		let boxBottom = y + 10;
		if (done) {
			// Keep the familiar tall box when there's room for it
			const minBottom = boxTop + BOX_MIN_HEIGHT + 30;
			boxBottom = Math.max(boxBottom, Math.min(minBottom, pageBottom - TOTALS_BLOCK_HEIGHT));
		}
		doc.rect(boxX, boxTop, BOX_WIDTH, boxBottom - boxTop).stroke();
		doc.y = boxBottom;
		first = false;

		if (!done) {
			doc.addPage();
			doc.y = MARGIN;
		}
	} while (i < items.length);
}

function drawTotals(doc, inv, taxRate) {
	doc.fontSize(12);
	if (doc.y + TOTALS_BLOCK_HEIGHT > doc.page.height - MARGIN) {
		doc.addPage();
		doc.y = MARGIN;
	}
	const labelX = 400;
	const dollarX = 475;
	const amountRight = 540;
	let y = doc.y + 25;
	const rows = [
		["Subtotal:", inv.subtotal],
		[`Tax ${taxRate}%:`, inv.tax],
		["Total:", inv.total],
	];
	for (const [label, amount] of rows) {
		doc.text(label, labelX, y, { lineBreak: false });
		doc.text("$", dollarX, y, { lineBreak: false });
		doc.text(formatMoney(amount), dollarX + 10, y, { width: amountRight - dollarX - 10, align: "right" });
		y += 17;
	}

	y += 30;
	doc.text(`Please make all checks payable to ${COMPANY.name}`, MARGIN, y, {
		width: doc.page.width - 2 * MARGIN,
		align: "center",
	});
	doc.text("Thank you for your business.", MARGIN, doc.y + 8, {
		width: doc.page.width - 2 * MARGIN,
		align: "center",
	});
}

module.exports = { buildInvoicePdf };
