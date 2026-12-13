import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import api, { inr, inrRounded } from "@/lib/api";
import {
  Printer,
  Download,
  MessageCircle,
  ArrowLeft,
  Circle,
} from "lucide-react";
import { jsPDF } from "jspdf";

export default function Bill() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const autoDownloadTriggered = useRef(false);
  const downloadInvoicePdfRef = useRef(null);
  const [s, setS] = useState(null);
  const [club, setClub] = useState("Sadda Adda Snooker");
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [customerPhone, setCustomerPhone] = useState("");

  useEffect(() => {
    api.get(`/sessions/${id}`).then((r) => setS(r.data));
    api
      .get("/club/me")
      .then((r) => setClub(r.data.name))
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    if (!s || !location.state?.autoDownload || autoDownloadTriggered.current) {
      return undefined;
    }

    let timeout;
    const frame = requestAnimationFrame(() => {
      timeout = setTimeout(() => {
        const download = downloadInvoicePdfRef.current;
        if (!download || autoDownloadTriggered.current) return;

        autoDownloadTriggered.current = true;
        download();
      }, 300);
    });

    return () => {
      cancelAnimationFrame(frame);
      if (timeout) clearTimeout(timeout);
    };
  }, [s, location.state?.autoDownload]);

  if (!s) return <div className="text-gray-400">Loading…</div>;
  const hours = Math.floor(s.duration_minutes / 60);
  const minutes = s.duration_minutes % 60;
  const gameTypeLabel = {
    snooker: "Snooker",
    mini_snooker: "Mini Snooker",
    pool: "Pool",
    ps5: "PS5",
  }[String(s.game_type || "").toLowerCase()] || s.game_type || "Game";

  const rdAmount = s.rd_selected
    ? Number(s.rd_amount ?? s.pricing_snapshot?.rd_price ?? 0)
    : 0;
  const tableChargeDisplay = s.game_timer_enabled
    ? Math.max(0, Number(s.table_amount || 0) - rdAmount)
    : Number(s.table_amount || 0);

  const formatPlayedTime = (seconds = 0) => {
    const totalMinutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
    return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
  };

  const fixedTimerSegments = (s.game_billing_segments || []).filter(
    (segment) => segment?.kind === "fixed",
  );

  const selectedTimerQuantity = fixedTimerSegments
    .map((segment) => {
      const explicitQuantity =
        segment.quantity_label ??
        segment.selected_amount ??
        segment.package_label ??
        segment.quantity;

      if (
        explicitQuantity !== undefined &&
        explicitQuantity !== null &&
        String(explicitQuantity).trim()
      ) {
        return String(explicitQuantity);
      }

      const selectedMinutes = Number(segment.duration_minutes || 0);
      if (!selectedMinutes) return "";
      if (selectedMinutes % 60 === 0) {
        return `${selectedMinutes / 60}h`;
      }
      return `${selectedMinutes}m`;
    })
    .filter(Boolean)
    .join(" + ");

  const timerPlayedSeconds =
    s.duration_seconds !== undefined && s.duration_seconds !== null
      ? Number(s.duration_seconds)
      : fixedTimerSegments.length
        ? fixedTimerSegments.reduce(
            (total, segment) => total + Number(segment.played_seconds || 0),
            0,
          )
        : Number(s.duration_minutes || 0) * 60;

  const tableDescription = `Table ${s.table_number || ""} · ${
    s.table?.table_name || s.table_name || ""
  }`.trim();

  const billingTypeLabel =
    s.billing_type === "membership"
      ? `Membership${s.membership_plan ? ` · ${s.membership_plan}` : ""}`
      : "Regular";

  const playerCountLabel =
    Number(s.player_count) > 0 ? `${s.player_count} player${Number(s.player_count) === 1 ? "" : "s"}` : null;

  const groupedSnacks = Object.values(
    (s.snacks || []).reduce((acc, item) => {
      const key = item.name;

      if (!acc[key]) {
        acc[key] = {
          ...item,
          quantity: Number(item.quantity || 1),
          subtotal: Number(item.subtotal || item.price),
        };
      } else {
        acc[key].quantity += Number(item.quantity || 1);
        acc[key].subtotal += Number(item.subtotal || item.price);
      }

      return acc;
    }, {}),
  );

  // Membership usage is supplied by the session endpoint. Keep this section
  // data-driven so the invoice never invents credit or expiry values.
  const membershipState = s.membership_state || {};
  const isMembershipBill = s.billing_type === "membership";
  const membershipMemberName =
    membershipState.member_name ||
    membershipState.customer_name ||
    s.membership_member_name ||
    s.member_name ||
    s.customer_name ||
    "Member";
  const membershipPlanName =
    membershipState.plan_name ||
    membershipState.membership_plan ||
    s.membership_plan ||
    "Membership";
  const usedSecondsToday = Number(membershipState.used_seconds_today ?? 0);
  const remainingSecondsToday = membershipState.remaining_seconds_today;
  const remainingTotalSeconds = membershipState.remaining_total_seconds;
  const dailyAllowanceSeconds =
    membershipState.daily_allowance_seconds ??
    membershipState.daily_limit_seconds ??
    membershipState.daily_credit_seconds ??
    (remainingSecondsToday !== undefined
      ? usedSecondsToday + Number(remainingSecondsToday || 0)
      : undefined);
  const membershipExpiry =
    membershipState.expires_at ||
    membershipState.expiry_date ||
    s.membership_expires_at ||
    s.membership_expiry_date;

  // Prefer an explicit API value. If it is not provided, derive the number
  // of calendar days from the membership expiry date and this bill's date.
  // Using the bill date keeps old/reprinted invoices stable.
  const getCalendarDaysRemaining = (expiryValue, referenceValue) => {
    if (!expiryValue) return undefined;

    const toCalendarDate = (value) => {
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const [year, month, day] = value.split("-").map(Number);
        return { year, month, day };
      }

      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return null;
      return {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
      };
    };

    const expiryDate = toCalendarDate(expiryValue);
    const referenceDate = toCalendarDate(
      referenceValue || s.ended_at || s.end_time || s.start_time || new Date(),
    );
    if (!expiryDate || !referenceDate) return undefined;

    const expiryDay = Date.UTC(
      expiryDate.year,
      expiryDate.month - 1,
      expiryDate.day,
    );
    const referenceDay = Date.UTC(
      referenceDate.year,
      referenceDate.month - 1,
      referenceDate.day,
    );
    return Math.max(0, Math.ceil((expiryDay - referenceDay) / 86400000));
  };

  const explicitRemainingValidityDays =
    membershipState.remaining_validity_days ??
    membershipState.days_until_expiry ??
    s.membership_days_left;

  const remainingValidityDays =
    explicitRemainingValidityDays != null
      ? Number(explicitRemainingValidityDays)
      : getCalendarDaysRemaining(
          membershipExpiry,
          s.ended_at || s.end_time || s.start_time,
        );

  const membershipStatus =
    membershipState.status ||
    (membershipState.is_active === false ? "Expired" : "Active");

  // Credit invoices can contain both a payment received at checkout and an
  // unpaid remainder. Prefer the explicit backend balance, with fallbacks
  // for older invoices created before the split-payment fields existed.
  const creditPayments = (s.payments || []).filter(
    (payment) => String(payment.method || "").toLowerCase() === "credit",
  );
  const creditRemainingAmount = Number(
    s.credit_remaining ??
      s.credit_amount ??
      (creditPayments.length
        ? creditPayments.reduce((total, payment) => total + Number(payment.amount || 0), 0)
        : s.billing_type === "credit" ? s.grand_total || 0 : 0),
  );
  const amountPaidAtCheckout = Number(
    s.payment_received_amount ??
      (s.payments || [])
        .filter((payment) => String(payment.method || "").toLowerCase() !== "credit")
        .reduce((total, payment) => total + Number(payment.amount || 0), 0),
  );
  const creditPaymentStatus = creditRemainingAmount > 0
    ? amountPaidAtCheckout > 0 ? "Partially Paid · Remaining on Credit" : "Added to Credit"
    : "Paid";
  const formatMembershipDate = (value) =>
    value ? new Date(value).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }) : "—";
  const membershipProgress = dailyAllowanceSeconds > 0
    ? Math.min(100, Math.max(0, (usedSecondsToday / Number(dailyAllowanceSeconds)) * 100))
    : 0;

  const downloadInvoicePdf = async () => {
    const invoiceNumber = String(s.invoice_no || id).replace(
      /[^a-zA-Z0-9_-]/g,
      "_",
    );
    const filename = `${invoiceNumber}.pdf`;

    try {
      // Generate a true vector PDF (text and lines), not a screenshot of the
      // page. This avoids the washed-out/grey output caused by canvas capture.
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 14;
      const contentWidth = pageWidth - margin * 2;
      const right = pageWidth - margin;
      let y = 15;

      const pdfText = (value) =>
        String(value ?? "—")
          .replace(/₹/g, "INR ")
          .replace(/[•·]/g, "-")
          .replace(/[–—]/g, "-");

      const moneyText = (value) => pdfText(inr(value));
      const dateText = (value) =>
        value ? pdfText(new Date(value).toLocaleString("en-IN")) : "—";
      const ensureSpace = (needed = 8) => {
        if (y + needed > pageHeight - 14) {
          doc.addPage();
          y = 15;
        }
      };
      const line = (color = [220, 220, 220]) => {
        doc.setDrawColor(...color);
        doc.setLineWidth(0.25);
        doc.line(margin, y, right, y);
        y += 5;
      };
      const sectionTitle = (label) => {
        ensureSpace(10);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(95, 105, 100);
        doc.text(pdfText(label.toUpperCase()), margin, y);
        y += 5;
      };
      const keyValue = (label, value, x, top, width, align = "left") => {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(125, 132, 128);
        doc.text(pdfText(label.toUpperCase()), align === "right" ? x + width : x, top, {
          align,
        });
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(30, 35, 32);
        const lines = doc.splitTextToSize(pdfText(value), width);
        doc.text(lines, align === "right" ? x + width : x, top + 5, {
          align,
        });
        return Math.max(10, lines.length * 4 + 5);
      };
      const tableRow = (description, qty, played, rate, amount, bold = false) => {
        const cols = [
          { x: margin, w: 66, text: description, align: "left" },
          { x: margin + 67, w: 18, text: qty, align: "right" },
          { x: margin + 87, w: 30, text: played, align: "right" },
          { x: margin + 119, w: 25, text: rate, align: "right" },
          { x: right, w: 0, text: amount, align: "right" },
        ];
        const wrapped = doc.splitTextToSize(pdfText(description), 64);
        const rowHeight = Math.max(7, wrapped.length * 4 + 3);
        ensureSpace(rowHeight + 2);
        doc.setFont("helvetica", bold ? "bold" : "normal");
        doc.setFontSize(8);
        doc.setTextColor(35, 40, 37);
        doc.text(wrapped, cols[0].x, y + 3);
        doc.text(pdfText(qty), cols[1].x + cols[1].w, y + 3, { align: "right" });
        doc.text(pdfText(played), cols[2].x + cols[2].w, y + 3, { align: "right" });
        doc.text(pdfText(rate), cols[3].x + cols[3].w, y + 3, { align: "right" });
        doc.text(pdfText(amount), right, y + 3, { align: "right" });
        y += rowHeight;
        doc.setDrawColor(232, 234, 232);
        doc.line(margin, y, right, y);
      };
      const summaryRow = (label, value, color = [45, 50, 47], bold = false) => {
        ensureSpace(7);
        doc.setFont("helvetica", bold ? "bold" : "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(105, 112, 108);
        doc.text(pdfText(label), margin, y);
        doc.setTextColor(...color);
        doc.text(pdfText(value), right, y, { align: "right" });
        y += 6;
      };
      const formatPdfPlayedTime = (seconds = 0) => {
        const totalMinutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
        return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
      };

      // Invoice header
      doc.setFillColor(20, 125, 67);
      doc.circle(margin + 5, y + 2, 4.5, "F");
      doc.setTextColor(20, 125, 67);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.text("TAX INVOICE", margin + 13, y);
      doc.setTextColor(25, 30, 27);
      doc.setFontSize(17);
      doc.text(pdfText(club), margin + 13, y + 7);
      doc.setFontSize(7);
      doc.setTextColor(120, 126, 122);
      doc.text("INVOICE NO", right, y - 1, { align: "right" });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(30, 35, 32);
      doc.text(pdfText(s.invoice_no || id), right, y + 5, { align: "right" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(120, 126, 122);
      doc.text(dateText(s.ended_at), right, y + 10, { align: "right" });
      y += 19;
      line();

      // Session information
      const half = (contentWidth - 12) / 2;
      const fields = [
        ["Customer", s.credit_customer_name || s.customer_name || "Walk-in", "Table", `${s.table_number || ""} - ${s.table?.table_name || s.table_name || ""}`],
        ["Start", dateText(s.start_time), "End", dateText(s.end_time)],
        ["Game", gameTypeLabel, "Billing", billingTypeLabel],
        ["Payment Type", s.billing_type === "credit" || s.payment_method === "credit" ? "Credit Billing" : "Paid Billing", "Players", playerCountLabel || "—"],
      ];
      fields.forEach(([leftLabel, leftValue, rightLabel, rightValue]) => {
        ensureSpace(15);
        const leftHeight = keyValue(leftLabel, leftValue, margin, y, half);
        const rightHeight = keyValue(rightLabel, rightValue, margin + half + 12, y, half, "right");
        y += Math.max(leftHeight, rightHeight) + 2;
      });
      if (s.billing_type === "credit") {
        summaryRow("Credit account reference", s.credit_reference || "Credit account", [160, 105, 25], true);
      }
      if (s.rd_selected) {
        summaryRow("R.D.", "Selected", [20, 125, 67], true);
      }
      line();

      // Membership summary: compact two-column layout with daily usage bar.
      if (isMembershipBill) {
        ensureSpace(42);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(105, 112, 108);
        doc.text("PS5 MEMBERSHIP SUMMARY", margin, y);
        y += 6;

        doc.setFontSize(11);
        doc.setTextColor(30, 35, 32);
        doc.text(pdfText(`${membershipMemberName} - ${membershipPlanName}`), margin, y);
        doc.setFontSize(8);
        doc.setTextColor(String(membershipStatus).toLowerCase() === "expired" ? 185 : 20, String(membershipStatus).toLowerCase() === "expired" ? 55 : 125, String(membershipStatus).toLowerCase() === "expired" ? 55 : 67);
        doc.text(pdfText(String(membershipStatus).toUpperCase()), right, y, { align: "right" });
        y += 8;

        const statColumnWidth = (contentWidth - 10) / 2;
        const stat = (label, value, x, top, align = "left") => {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          doc.setTextColor(115, 122, 118);
          doc.text(pdfText(label), align === "right" ? x + statColumnWidth : x, top, { align });
          doc.setFont("helvetica", "bold");
          doc.setFontSize(9);
          doc.setTextColor(35, 40, 37);
          // Put the value on its own line so it cannot overlap the label.
          doc.text(pdfText(value), align === "right" ? x + statColumnWidth : x, top + 5, { align });
        };
        stat("Played today", formatPdfPlayedTime(usedSecondsToday), margin, y);
        stat("Today's time left", remainingSecondsToday != null ? formatPdfPlayedTime(remainingSecondsToday) : "—", margin + statColumnWidth + 10, y, "right");
        y += 11;
        stat("Total time left", remainingTotalSeconds != null ? formatPdfPlayedTime(remainingTotalSeconds) : "—", margin, y);
        stat("Membership days left", remainingValidityDays != null ? `${remainingValidityDays} days` : "—", margin + statColumnWidth + 10, y, "right");
        y += 12;

        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(115, 122, 118);
        const dailyUsageLabel = dailyAllowanceSeconds > 0
          ? `Daily usage: ${formatPdfPlayedTime(usedSecondsToday)} / ${formatPdfPlayedTime(dailyAllowanceSeconds)}`
          : `Daily usage: ${formatPdfPlayedTime(usedSecondsToday)}`;
        doc.text(pdfText(dailyUsageLabel), margin, y);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(20, 125, 67);
        doc.text(`${membershipProgress.toFixed(1)}%`, right, y, { align: "right" });
        y += 4;
        doc.setFillColor(230, 233, 231);
        doc.roundedRect(margin, y, contentWidth, 3, 1.5, 1.5, "F");
        if (membershipProgress > 0) {
          doc.setFillColor(20, 160, 85);
          doc.roundedRect(margin, y, Math.max(1, contentWidth * membershipProgress / 100), 3, 1.5, 1.5, "F");
        }
        y += 7;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(115, 122, 118);
        const allowanceFooter = dailyAllowanceSeconds != null
          ? `Daily allowance: ${Math.round(Number(dailyAllowanceSeconds) / 60)} minutes`
          : "Daily allowance: —";
        const expiryFooter = membershipExpiry
          ? `Expires ${new Date(membershipExpiry).toLocaleDateString("en-IN")}`
          : "Expiry: —";
        doc.text(pdfText(`${allowanceFooter}  ·  ${expiryFooter}`), margin, y);
        y += 5;
        line();
      }

      // Item table
      ensureSpace(15);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(110, 118, 113);
      doc.text("DESCRIPTION", margin, y);
      doc.text("QTY", margin + 85, y, { align: "right" });
      doc.text("AMOUNT PLAYED", margin + 117, y, { align: "right" });
      doc.text("RATE", margin + 143, y, { align: "right" });
      doc.text("AMOUNT", right, y, { align: "right" });
      y += 4;
      line([205, 210, 206]);

      if (s.game_timer_enabled) {
        tableRow(tableDescription, selectedTimerQuantity || "-", formatPdfPlayedTime(timerPlayedSeconds), "Session charge", moneyText(tableChargeDisplay));
      } else if ((s.frames || []).length > 0) {
        (s.frames || []).forEach((frame) => {
          const played = frame.duration_seconds ?? Number(frame.duration_minutes || 0) * 60;
          tableRow(
            tableDescription,
            frame.quantity_label || frame.selected_amount || frame.package_label || frame.quantity || "-",
            formatPdfPlayedTime(played),
            `${moneyText(s.rate_used)}/hr`,
            moneyText(frame.amount || 0),
          );
        });
      } else {
        tableRow(
          tableDescription,
          s.quantity_label || s.selected_amount || s.package_label || "-",
          formatPdfPlayedTime(s.duration_seconds ?? Number(s.duration_minutes || 0) * 60),
          `${moneyText(s.rate_used)}/hr`,
          moneyText(s.table_amount),
        );
      }
      groupedSnacks.forEach((item) => {
        tableRow(item.name, item.quantity, "-", moneyText(item.price), moneyText(item.subtotal));
      });
      y += 4;
      line();

      // Totals and payment details
      summaryRow("Table Charge", moneyText(tableChargeDisplay));
      if (s.rd_selected) summaryRow("R.D. Add-on", moneyText(rdAmount));
      summaryRow("Snacks Total", moneyText(s.snacks_amount));
      summaryRow("Discount", `- ${moneyText(s.discount)}`);
      summaryRow(`Tax (${s.tax_percent}%)`, moneyText(s.tax_amount));
      if (s.billing_type === "credit" || (s.payments && s.payments.length > 0)) {
        y += 2;
        line();
        sectionTitle("Payment Details");
        if (s.billing_type === "credit" && creditRemainingAmount > 0) {
          summaryRow("Added to Customer Credit", moneyText(creditRemainingAmount), [160, 105, 25], true);
        }
        (s.payments || [])
          .filter((payment) => s.billing_type !== "credit" || String(payment.method || "").toLowerCase() !== "credit")
          .forEach((payment) => {
            summaryRow(`Amount Paid (${String(payment.method || "Payment").toUpperCase()})`, moneyText(payment.amount));
          });
        summaryRow("Status", s.billing_type === "credit" ? creditPaymentStatus : "Paid", creditRemainingAmount > 0 ? [160, 105, 25] : [20, 125, 67], true);
      }
      if (s.payment_notes) summaryRow("Payment Note", s.payment_notes);
      if (s.ended_by_name) summaryRow("Processed By", s.ended_by_name);
      y += 2;
      line();
      ensureSpace(18);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(75, 82, 77);
      doc.text("GRAND TOTAL", margin, y + 2);
      doc.setFontSize(17);
      doc.setTextColor(20, 125, 67);
      doc.text(moneyText(s.grand_total), right, y + 3, { align: "right" });
      y += 13;
      ensureSpace(10);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(125, 132, 128);
      doc.text(`Thank you for playing at ${pdfText(club)}. Rack 'em up again soon.`, pageWidth / 2, y + 4, { align: "center" });

      doc.save(filename);
    } catch (error) {
      console.error("Invoice PDF generation failed:", error);
      alert("Could not generate the invoice PDF. Please try again.");
    }
  };

  downloadInvoicePdfRef.current = downloadInvoicePdf;

  const shareWA = () => {
    setCustomerPhone("");
    setShowWhatsAppModal(true);
  };

  const sendWhatsAppBill = () => {
    const phone = customerPhone.replace(/\D/g, "");

    if (phone.length !== 10) {
      alert("Enter a valid 10-digit mobile number.");
      return;
    }

    const message = `Hello! Thank you for visiting ${club}. Your invoice ${s.invoice_no} is ready. Please find your bill attached.`;

    const whatsappUrl = `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`;

    const whatsappWindow = window.open(whatsappUrl, "_blank");

    if (!whatsappWindow) {
      alert("Please allow popups for CUE OPS.");
      return;
    }

    setShowWhatsAppModal(false);
    window.print();
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto" data-testid="bill-page">
      <style>{`
        @page { size: A4 portrait; margin: 4mm; }
        @media print {
          html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
          body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          [data-testid="bill-page"] { display: block !important; width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
          [data-testid="bill-page"] > :not(#printable-bill) { display: none !important; }
          #printable-bill {
            box-sizing: border-box !important;
            width: 100% !important;
            max-width: 100% !important;
            padding: 6mm !important;
            margin: 0 !important;
            border: 1px solid #ddd !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            font-size: 10px !important;
            line-height: 1.2 !important;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          #printable-bill .text-2xl { font-size: 18px !important; line-height: 1.2 !important; }
          #printable-bill .text-4xl { font-size: 25px !important; line-height: 1.1 !important; }
          #printable-bill .pb-6 { padding-bottom: 8px !important; }
          #printable-bill .py-6 { padding-top: 8px !important; padding-bottom: 8px !important; }
          #printable-bill .pt-4 { padding-top: 8px !important; }
          #printable-bill .mt-8 { margin-top: 8px !important; }
          #printable-bill .mt-2 { margin-top: 3px !important; }
          #printable-bill .gap-6 { gap: 8px !important; }
          #printable-bill .gap-3 { gap: 8px !important; }
          #printable-bill .space-y-2 > :not([hidden]) ~ :not([hidden]) { margin-top: 4px !important; }
          #printable-bill .space-y-1.5 > :not([hidden]) ~ :not([hidden]) { margin-top: 3px !important; }
          #printable-bill th { padding-bottom: 4px !important; }
          #printable-bill td { padding-top: 4px !important; padding-bottom: 4px !important; }
          #printable-bill tr { break-inside: avoid !important; page-break-inside: avoid !important; }
          #printable-bill table { font-size: 10px !important; }
        }
      `}</style>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          onClick={() => navigate(-1)}
          className="h-11 px-4 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white flex items-center gap-2"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => window.print()}
            data-testid="print-bill"
            className="h-11 px-4 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white flex items-center gap-2"
          >
            <Printer className="w-4 h-4" /> Print
          </button>
          <button
            onClick={downloadInvoicePdf}
            data-testid="download-pdf"
            className="h-11 px-4 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white flex items-center gap-2"
          >
            <Download className="w-4 h-4" /> PDF
          </button>
          <button
            onClick={shareWA}
            data-testid="share-whatsapp"
            className="h-11 px-4 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center gap-2"
          >
            <MessageCircle className="w-4 h-4" /> WhatsApp
          </button>
        </div>
      </div>

      <div
        id="printable-bill"
        className="bg-[#141414] border border-[#262626] rounded-2xl p-8 fade-up"
      >
        <div className="flex items-start justify-between border-b border-[#262626] pb-6">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-green-700 flex items-center justify-center">
              <Circle className="w-6 h-6 fill-white/20" />
            </div>
            <div>
              <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold">
                Tax Invoice
              </div>
              <div className="text-2xl font-bold tracking-tight">{club}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Invoice No
            </div>
            <div className="font-mono font-bold">{s.invoice_no}</div>
            {(s.billing_type === "credit" || s.payment_method === "credit") && (
              <div className="mt-2 inline-flex rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-amber-300">
                Credit Billing
              </div>
            )}
            <div className="text-xs text-gray-500 mt-2">
              {new Date(s.ended_at).toLocaleString()}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-6 py-6 border-b border-[#262626]">
          <div>
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Customer
            </div>
            <div className="font-semibold mt-1">
              {s.credit_customer_name || s.customer_name || "Walk-in"}
            </div>
            {s.billing_type === "credit" && (
              <div className="text-xs font-semibold text-amber-400 mt-1">
                Added to customer credit · {s.credit_reference || "Credit account"}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Table
            </div>
            <div className="font-semibold mt-1">
              {s.table_number} · {s.table?.table_name}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Start
            </div>
            <div className="font-mono text-sm mt-1">
              {new Date(s.start_time).toLocaleString()}
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              End
            </div>
            <div className="font-mono text-sm mt-1">
              {new Date(s.end_time).toLocaleString()}
            </div>
          </div>

          <div>
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Game
            </div>
            <div className="font-semibold mt-1">{gameTypeLabel}</div>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Billing
            </div>
            <div className="font-semibold mt-1">{billingTypeLabel}</div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
              Payment Type
            </div>
            <div className={`font-semibold mt-1 ${s.billing_type === "credit" || s.payment_method === "credit" ? "text-amber-300" : "text-green-400"}`}>
              {s.billing_type === "credit" || s.payment_method === "credit" ? "Credit Billing" : "Paid Billing"}
            </div>
          </div>
          {playerCountLabel && (
            <div className="text-right">
              <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
                Players
              </div>
              <div className="font-semibold mt-1">{playerCountLabel}</div>
            </div>
          )}
          {s.rd_selected && (
            <div className="text-right">
              <div className="text-xs uppercase tracking-wider text-gray-500 font-bold">
                R.D.
              </div>
              <div className="font-semibold mt-1 text-green-400">Selected</div>
            </div>
          )}
        </div>

        {isMembershipBill && (
          <div className="py-5 border-b border-[#262626]" data-testid="membership-bill-summary">
            <div className="text-xs uppercase tracking-wider text-gray-500 font-bold mb-2">
              PS5 Membership Summary
            </div>
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="font-bold text-base">
                {membershipMemberName} <span className="text-gray-500">·</span> {membershipPlanName}
              </div>
              <div className={`text-xs font-bold uppercase ${String(membershipStatus).toLowerCase() === "expired" ? "text-red-400" : "text-green-500"}`}>
                {membershipStatus}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-8 gap-y-5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">Played today</span>
                <span className="font-bold tabular-nums">{formatPlayedTime(usedSecondsToday)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">Today's time left</span>
                <span className="font-bold tabular-nums">{remainingSecondsToday != null ? formatPlayedTime(remainingSecondsToday) : "—"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">Total time left</span>
                <span className="font-bold tabular-nums">{remainingTotalSeconds != null ? formatPlayedTime(remainingTotalSeconds) : "—"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">Membership days left</span>
                <span className="font-bold tabular-nums">{remainingValidityDays != null ? `${remainingValidityDays} days` : "—"}</span>
              </div>
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between gap-3 text-xs mb-2">
                <span className="text-gray-500">
                  Daily usage: {formatPlayedTime(usedSecondsToday)} / {dailyAllowanceSeconds != null ? formatPlayedTime(dailyAllowanceSeconds) : "—"}
                </span>
                <span className="font-bold text-green-500 tabular-nums">{membershipProgress.toFixed(1)}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-[#292929] overflow-hidden">
                <div
                  className="h-full rounded-full bg-green-600 transition-none"
                  style={{ width: `${membershipProgress}%` }}
                />
              </div>
              <div className="text-xs text-gray-500 mt-2">
                Daily allowance: {dailyAllowanceSeconds != null ? `${Math.round(Number(dailyAllowanceSeconds) / 60)} minutes` : "—"}
                <span className="mx-1">·</span>
                Expires {formatMembershipDate(membershipExpiry)}
              </div>
            </div>
          </div>
        )}

        <div className="py-6 border-b border-[#262626]">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold">
                <th className="pb-2">Description</th>
                <th className="pb-2 text-right">Qty</th>
                <th className="pb-2 text-right">Amount Played</th>
                <th className="pb-2 text-right">Rate</th>
                <th className="pb-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {/*
                Timer-based sessions calculate the charge at session level.
                The backend intentionally stores frame amounts as zero for
                these sessions, so never show those zero-value frame rows.
              */}
              {s.game_timer_enabled ? (
                <tr className="border-t border-[#262626]">
                  <td className="py-2.5">{tableDescription}</td>
                  <td className="py-2.5 text-right font-mono">
                    {selectedTimerQuantity || "—"}
                  </td>
                  <td className="py-2.5 text-right font-mono">
                    {formatPlayedTime(timerPlayedSeconds)}
                  </td>
                  <td className="py-2.5 text-right font-mono">
                    Session charge
                  </td>
                  <td className="py-2.5 text-right font-mono font-bold">
                    {inr(tableChargeDisplay)}
                  </td>
                </tr>
              ) : (s.frames || []).length > 0 ? (
                (s.frames || []).map((f) => (
                  <tr key={f.id || f.frame_number} className="border-t border-[#262626]">
                    <td className="py-2.5">{tableDescription}</td>
                    <td className="py-2.5 text-right font-mono">
                      {f.quantity_label || f.selected_amount || f.package_label || f.quantity || "—"}
                    </td>
                    <td className="py-2.5 text-right font-mono">
                      {formatPlayedTime(
                        f.duration_seconds ?? Number(f.duration_minutes || 0) * 60,
                      )}
                    </td>
                    <td className="py-2.5 text-right font-mono">
                      {inr(s.rate_used)}/hr
                    </td>
                    <td className="py-2.5 text-right font-mono font-bold">
                      {inr(f.amount || 0)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr className="border-t border-[#262626]">
                  <td className="py-2.5">{tableDescription}</td>
                  <td className="py-2.5 text-right font-mono">
                    {s.quantity_label || s.selected_amount || s.package_label || "—"}
                  </td>
                  <td className="py-2.5 text-right font-mono">
                    {formatPlayedTime(
                      s.duration_seconds ?? Number(s.duration_minutes || 0) * 60,
                    )}
                  </td>
                  <td className="py-2.5 text-right font-mono">
                    {inr(s.rate_used)}/hr
                  </td>
                  <td className="py-2.5 text-right font-mono font-bold">
                    {inr(s.table_amount)}
                  </td>
                </tr>
              )}
              {groupedSnacks.map((it, i) => (
                <tr key={`sn-${i}`} className="border-t border-[#262626]">
                  <td className="py-2.5">{it.name}</td>
                  <td className="py-2.5 text-right font-mono">{it.quantity}</td>
                  <td className="py-2.5 text-right font-mono">—</td>
                  <td className="py-2.5 text-right font-mono">
                    {inr(it.price)}
                  </td>
                  <td className="py-2.5 text-right font-mono font-bold">
                    {inr(it.subtotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="py-6 space-y-2 text-sm">
          <div data-testid="bill-table-charge">
            <Row label="Table Charge" value={inr(tableChargeDisplay)} />
          </div>
          {s.rd_selected && (
            <div data-testid="bill-rd-charge">
              <Row label="R.D. Add-on" value={inr(rdAmount)} />
            </div>
          )}
          <Row label="Snacks Total" value={inr(s.snacks_amount)} />
          <Row label="Discount" value={`- ${inr(s.discount)}`} />
          <Row label={`Tax (${s.tax_percent}%)`} value={inr(s.tax_amount)} />
        </div>
        {(s.billing_type === "credit" || (s.payments && s.payments.length > 0)) && (
          <div className="border-t border-[#262626] pt-4 pb-2">
            <div className="text-xs uppercase tracking-[0.2em] text-gray-500 font-bold mb-2">
              Payment Details
            </div>
            <div className="space-y-1.5 text-sm">
              {s.billing_type === "credit" && creditRemainingAmount > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-amber-300 uppercase tracking-wider text-xs font-bold">Added to Customer Credit</span>
                  <span className="font-mono text-amber-300">{inr(creditRemainingAmount)}</span>
                </div>
              )}
              {(s.payments || [])
                .filter((p) => s.billing_type !== "credit" || String(p.method || "").toLowerCase() !== "credit")
                .map((p, i) => (
                <div key={i} className="flex items-center justify-between">
                  <span className="text-gray-300 uppercase tracking-wider text-xs font-bold">
                    Amount Paid ({p.method})
                  </span>
                  <span className="font-mono">{inr(p.amount)}</span>
                </div>
              ))}
              <div className="flex items-center justify-between pt-2 mt-2 border-t border-[#262626]">
                <span className="text-green-400 uppercase tracking-wider text-xs font-bold">
                  Status
                </span>
                <span className={`font-bold text-xs uppercase tracking-wider ${s.billing_type === "credit" && creditRemainingAmount > 0 ? "text-amber-300" : "text-green-400"}`}>
                  {s.billing_type === "credit" ? creditPaymentStatus : "Paid"}
                </span>
              </div>
            </div>
          </div>
        )}
        {(s.payment_notes || s.ended_by_name) && (
          <div className="border-t border-[#262626] pt-4 pb-2 space-y-2 text-sm">
            {s.payment_notes && (
              <Row label="Payment Note" value={s.payment_notes} />
            )}
            {s.ended_by_name && (
              <Row label="Processed By" value={s.ended_by_name} />
            )}
          </div>
        )}
        <div className="pt-4 border-t border-[#262626] flex items-center justify-between">
          <div className="text-sm uppercase tracking-[0.2em] font-bold text-gray-400">
            Grand Total
          </div>
          <div
            className="text-4xl font-bold font-mono text-green-400"
            data-testid="bill-grand-total"
          >
            {inr(s.grand_total)}
          </div>
        </div>
        <div className="mt-8 text-center text-xs text-gray-500">
          Thank you for playing at {club}. Rack 'em up again soon.
        </div>
      </div>

      {/* WhatsApp Number Popup */}
      {showWhatsAppModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#303030] bg-[#141414] p-6 shadow-2xl">
            <div className="mb-5">
              <h2 className="text-xl font-bold text-white">
                Send Bill on WhatsApp
              </h2>
              <p className="mt-1 text-sm text-gray-400">
                Enter the customer's WhatsApp number.
              </p>
            </div>

            <label className="mb-2 block text-sm font-medium text-gray-300">
              Mobile Number
            </label>

            <div className="flex gap-2">
              <div className="flex h-12 items-center gap-2 rounded-xl border border-[#333] bg-[#1c1c1c] px-3 text-white">
                <span>🇮🇳</span>
                <span className="font-semibold">+91</span>
              </div>

              <input
                type="tel"
                inputMode="numeric"
                autoFocus
                maxLength={10}
                placeholder="Enter 10-digit number"
                value={customerPhone}
                onChange={(e) =>
                  setCustomerPhone(
                    e.target.value.replace(/\D/g, "").slice(0, 10),
                  )
                }
                className="h-12 min-w-0 flex-1 rounded-xl border border-[#333] bg-[#1c1c1c] px-4 text-white outline-none focus:border-green-600"
              />
            </div>

            <p className="mt-2 text-xs text-gray-500">
              {customerPhone.length}/10 digits
            </p>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(false)}
                className="h-11 flex-1 rounded-xl border border-[#333] text-gray-300 hover:bg-[#222]"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={sendWhatsAppBill}
                disabled={customerPhone.length !== 10}
                className="h-11 flex-1 rounded-xl bg-green-700 font-semibold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Send Bill
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-gray-400">{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}
