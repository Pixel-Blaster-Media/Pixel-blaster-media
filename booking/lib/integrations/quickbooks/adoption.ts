import { previewTotals } from "./canada";
import { validateInvoiceReceipt } from "./receipt";

type Obj = Record<string, unknown>;
function object(v: unknown): Obj {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Missing invoice evidence");
  return v as Obj;
}

export function verifyAdoption(
  value: unknown,
  expected: unknown,
  invoiceId: string,
  rate?: number,
  taxableFlags?: boolean[],
) {
  const inv = object(value),
    body = object(expected),
    receipt = validateInvoiceReceipt(inv);
  if (
    receipt.invoiceId !== invoiceId ||
    typeof body.PrivateNote !== "string" ||
    inv.PrivateNote !== body.PrivateNote ||
    object(inv.CustomerRef).value !== object(body.CustomerRef).value ||
    receipt.status === "void"
  )
    throw Error("Invoice identity mismatch");

  const canadian = body.GlobalTaxCalculation === "TaxExcluded";
  const lines = (v: unknown) => {
    if (
      !Array.isArray(v) ||
      !v.length ||
      v.some((l) => !["SalesItemLineDetail", "SubTotalLineDetail"].includes(String(object(l).DetailType)))
    ) {
      throw Error("Unsupported invoice lines");
    }
    return v
      .filter((l) => object(l).DetailType === "SalesItemLineDetail")
      .map((l) => {
        const line = object(l),
          detail = object(line.SalesItemLineDetail);
        return {
          amount: line.Amount,
          description: line.Description,
          item: object(detail.ItemRef).value,
          qty: detail.Qty,
          price: detail.UnitPrice,
          tax: canadian ? object(detail.TaxCodeRef).value : null,
        };
      });
  };
  const expectedLines = lines(body.Line);
  if (!expectedLines.length || JSON.stringify(lines(inv.Line)) !== JSON.stringify(expectedLines))
    throw Error("Invoice lines mismatch");
  const subtotal = expectedLines.reduce((total, line) => total + Math.round(Number(line.amount) * 100), 0);
  if (canadian) {
    if (
      inv.GlobalTaxCalculation !== "TaxExcluded" ||
      object(inv.CurrencyRef).value !== "CAD" ||
      object(inv.BillEmail).Address !== object(body.BillEmail).Address ||
      !rate ||
      !Number.isFinite(rate) ||
      !expectedLines.every((l) => typeof l.tax === "string" && l.tax.length)
    ) {
      throw Error("Canadian invoice mismatch");
    }
    if (!Array.isArray(taxableFlags) || taxableFlags.length !== expectedLines.length)
      throw Error("Missing tax evidence");
    const totals = previewTotals(
      expectedLines.map((l, i) => ({
        amountCents: Math.round(Number(l.amount) * 100),
        description: String(l.description),
        taxable: taxableFlags[i],
      })),
      rate,
    );
    const tax = object(inv.TxnTaxDetail).TotalTax;
    if (
      typeof tax !== "number" ||
      !Number.isFinite(tax) ||
      Math.abs(tax * 100 - Math.round(tax * 100)) > 0.00001 ||
      tax < 0 ||
      ![totals.tax, totals.groupedTax].includes(Math.round(tax * 100)) ||
      subtotal + Math.round(tax * 100) !== receipt.totalCents
    )
      throw Error("Invoice tax mismatch");
  } else if (subtotal !== receipt.totalCents) throw Error("Invoice total mismatch");
  return receipt;
}
