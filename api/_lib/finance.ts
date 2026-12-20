/**
 * Server-authoritative financial, GST, invoice-numbering, and phone-masking helpers.
 * Never trust totals, tax amounts, or unit prices submitted directly from the browser.
 * All monetary amounts are integer paise.
 */

export type GstSupplyType = 'intra_state' | 'inter_state';

export interface AuthoritativeSaleLineInput {
  inventoryId: string;
  batchId: string;
  productName: string;
  batchNumber: string;
  expiryDate: string;
  hsnCode?: string | null;
  quantity: number;
  /** Must come from DB batch/product MRP — NEVER from client request */
  unitMrpPaise: number;
  /** Must come from DB product/rule GST percent — NEVER from client request */
  gstPercent: 0 | 5 | 12 | 18;
}

export interface ComputedSaleLine extends AuthoritativeSaleLineInput {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

export interface ComputedSaleTotals {
  lines: ComputedSaleLine[];
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

export function splitInclusiveGstPaise(
  grossPaise: number,
  gstPercent: number,
  supplyType: GstSupplyType
): { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number } {
  const safeGross = Math.max(0, Math.round(grossPaise));
  if (gstPercent <= 0 || safeGross === 0) {
    return { taxablePaise: safeGross, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  }
  const taxablePaise = Math.round((safeGross * 100) / (100 + gstPercent));
  const totalTaxPaise = safeGross - taxablePaise;

  if (supplyType === 'inter_state') {
    return { taxablePaise, cgstPaise: 0, sgstPaise: 0, igstPaise: totalTaxPaise };
  }
  const cgstPaise = Math.floor(totalTaxPaise / 2);
  const sgstPaise = totalTaxPaise - cgstPaise;
  return { taxablePaise, cgstPaise, sgstPaise, igstPaise: 0 };
}

export function computeAuthoritativeSaleTotals(params: {
  lines: AuthoritativeSaleLineInput[];
  discountPaise?: number;
  supplyType: GstSupplyType;
  roundOffBill?: boolean;
}): ComputedSaleTotals {
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new Error('SALE_LINES_EMPTY');
  }

  let subtotalPaise = 0;
  for (const line of params.lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error('INVALID_LINE_QUANTITY');
    }
    if (!Number.isInteger(line.unitMrpPaise) || line.unitMrpPaise <= 0) {
      throw new Error('INVALID_UNIT_PRICE');
    }
    subtotalPaise += line.unitMrpPaise * line.quantity;
  }

  const rawDiscount = Math.round(params.discountPaise ?? 0);
  if (!Number.isInteger(rawDiscount) || rawDiscount < 0) {
    throw new Error('INVALID_DISCOUNT');
  }
  if (rawDiscount > subtotalPaise) {
    throw new Error('DISCOUNT_EXCEEDS_SUBTOTAL');
  }

  // Allocate invoice-level discount proportionally across lines (last line absorbs rounding remainder)
  let remainingDiscount = rawDiscount;
  let taxableSum = 0;
  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;

  const computedLines: ComputedSaleLine[] = params.lines.map((line, index) => {
    const grossLine = line.unitMrpPaise * line.quantity;
    const lineDiscount =
      rawDiscount === 0
        ? 0
        : index === params.lines.length - 1
          ? remainingDiscount
          : Math.min(remainingDiscount, Math.round((rawDiscount * grossLine) / subtotalPaise));
    remainingDiscount -= lineDiscount;

    const discountedLineTotal = grossLine - lineDiscount;
    const gst = splitInclusiveGstPaise(discountedLineTotal, line.gstPercent, params.supplyType);
    taxableSum += gst.taxablePaise;
    cgstSum += gst.cgstPaise;
    sgstSum += gst.sgstPaise;
    igstSum += gst.igstPaise;

    return {
      ...line,
      taxablePaise: gst.taxablePaise,
      cgstPaise: gst.cgstPaise,
      sgstPaise: gst.sgstPaise,
      igstPaise: gst.igstPaise,
      lineTotalPaise: discountedLineTotal,
    };
  });

  const preRoundTotal = subtotalPaise - rawDiscount;
  const roundedTotal = params.roundOffBill ? Math.round(preRoundTotal / 100) * 100 : preRoundTotal;
  const roundOffPaise = roundedTotal - preRoundTotal;

  return {
    lines: computedLines,
    subtotalPaise,
    discountPaise: rawDiscount,
    taxablePaise: taxableSum,
    cgstPaise: cgstSum,
    sgstPaise: sgstSum,
    igstPaise: igstSum,
    roundOffPaise,
    totalPaise: roundedTotal,
  };
}

export function computeAuthoritativePurchaseTotals(params: {
  lines: Array<{
    quantity: number;
    purchaseRatePaise: number;
    gstPercent: 0 | 5 | 12 | 18;
  }>;
  supplyType: GstSupplyType;
}): {
  lines: Array<{ taxablePaise: number; taxPaise: number; lineTotalPaise: number }>;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
} {
  let taxableSum = 0;
  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;

  const lines = params.lines.map((line) => {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error('INVALID_PURCHASE_QUANTITY');
    }
    if (!Number.isInteger(line.purchaseRatePaise) || line.purchaseRatePaise < 0) {
      throw new Error('INVALID_PURCHASE_RATE');
    }
    const taxablePaise = line.quantity * line.purchaseRatePaise;
    const taxPaise = Math.round((taxablePaise * line.gstPercent) / 100);
    if (params.supplyType === 'inter_state') {
      igstSum += taxPaise;
    } else {
      const half = Math.floor(taxPaise / 2);
      cgstSum += half;
      sgstSum += taxPaise - half;
    }
    taxableSum += taxablePaise;
    return {
      taxablePaise,
      taxPaise,
      lineTotalPaise: taxablePaise + taxPaise,
    };
  });

  return {
    lines,
    taxablePaise: taxableSum,
    cgstPaise: cgstSum,
    sgstPaise: sgstSum,
    igstPaise: igstSum,
    totalPaise: taxableSum + cgstSum + sgstSum + igstSum,
  };
}

export function formatInvoiceNumber(prefix: string, sequence: number, dateIso: string = new Date().toISOString().slice(0, 10)): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'MZ';
  const [yearStr, monthStr] = dateIso.split('-');
  const year = Number(yearStr) || new Date().getUTCFullYear();
  const month = Number(monthStr) || 4;
  const fyStart = month >= 4 ? year : year - 1;
  const fyEnd = (fyStart + 1) % 100;
  return `${cleanPrefix}/${String(fyStart).slice(-2)}-${String(fyEnd).padStart(2, '0')}/${String(sequence).padStart(5, '0')}`;
}

export function maskCustomerPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return 'XXXX';
  return `${'X'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function getKolkataTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
