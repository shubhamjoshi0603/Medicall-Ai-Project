const PDFDocument = require("pdfkit");

function renderConfirmation(fields) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 56 });
    const chunks = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.fontSize(22).fillColor("#0f766e").text("MediCall AI");
    doc.fontSize(16).text("Appointment confirmation").moveDown();
    for (const [label, value] of fields) {
      doc.fillColor("#334155").fontSize(10).text(label);
      doc.fillColor("#101828").fontSize(13).text(String(value ?? "")).moveDown(0.6);
    }
    doc.end();
  });
}
module.exports = { renderConfirmation };
