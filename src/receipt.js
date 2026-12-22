import PDFDocument from "pdfkit";
import { patient } from "./auth.js";
import { slots, check } from "./db.js";
export function receipt(app) {
  app.get("/api/receipt/:id", patient, async ({ params, user }, r) => {
    const a = await slots.findOne({
      _id: params.id,
      patient: user._id,
      payment: "Paid",
    });
    check(a, "Receipt unavailable", 404);
    r.type("application/pdf");
    const pdf = new PDFDocument({ margin: 60 });
    pdf.pipe(r);
    pdf
      .fillColor("#006e65")
      .fontSize(28)
      .text("CareSync")
      .moveDown()
      .fontSize(18)
      .text("Consultation receipt | TEST")
      .moveDown();
    pdf.fillColor("#173849").fontSize(12);
    for (const line of [
      "Booking " + a._id,
      a.patientName,
      a.doctorName + " | Registration " + a.license,
      a.clinic,
      a.date + "   " + a.start + " - " + a.end + " (Dhaka)   " + a.mode,
      "Consultation fee     BDT " + a.fee,
      "Service fee              BDT 0",
      "Total paid                BDT " + a.fee,
      "Transaction " + a.transaction,
      a.paidAt.toISOString(),
      "Academic demonstration only",
    ])
      pdf.text(line).moveDown(0.7);
    pdf.end();
  });
}
