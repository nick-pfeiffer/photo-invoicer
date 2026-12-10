const fs = require("fs");
const path = require("path");
const express = require("express");
const business = require("./lib/business");

const PORT = process.env.PORT || 3000;
const app = express();

// The page, with the business name filled in.
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = fs
	.readFileSync(path.join(__dirname, "public", "index.html"), "utf8")
	.replace("{{BUSINESS_NAME}}", escapeHtml(business.name));
app.get(["/", "/index.html"], (req, res) => res.type("html").send(page));

app.use(express.static(path.join(__dirname, "public")));
app.use("/api", require("./lib/routes"));

app.listen(PORT, () => {
	console.log(`Photo Invoicer for ${business.name} (${path.basename(business.file)})`);
	console.log(`Open http://localhost:${PORT}`);
});
