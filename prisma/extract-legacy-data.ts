/**
 * Legacy MySQL Backup Extraction & Transformation Script
 * ======================================================
 * Parses `backend/prisma/ECOTEC BACKUP.sql`, fixes character encoding /
 * mojibake issues, normalizes whitespace, parses warranty tags, and writes
 * clean, modular JSON files into `backend/prisma/legacy-data/`.
 *
 * Usage:
 *   npx tsx prisma/extract-legacy-data.ts
 */

import fs from 'fs';
import path from 'path';

const SQL_PATH = path.resolve(__dirname, 'ECOTEC BACKUP.sql');
const OUTPUT_DIR = path.resolve(__dirname, 'legacy-data');

type SqlValue = string | number | null;
type RawRow = Record<string, SqlValue>;

/**
 * Fix common UTF-8-as-Latin1/CP1252 mojibake sequences without corrupting
 * already-valid UTF-8 characters.
 */
function fixMojibake(input: string): string {
  let s = input;

  // Common double-encoded / CP1252 mojibake sequences
  const replacements: Array<[RegExp, string]> = [
    [/\u00e2\u20ac\u2122/g, "'"],     // â€™ -> '
    [/\u00e2\u20ac\u02dc/g, "'"],     // â€˜ -> '
    [/\u00e2\u20ac\u0153/g, '"'],     // â€œ -> "
    [/\u00e2\u20ac\u009d/g, '"'],     // â€\x9d -> "
    [/\u00e2\u20ac\u201d/g, '"'],     // â€” (sometimes used for ”) -> "
    [/\u00e2\u20ac\u201c/g, '-'],     // â€“ -> -
    [/\u00e2\u20ac\u00b3/g, '"'],     // â€³ -> "
    [/\u00e2\u20ac\u00b2/g, "'"],     // â€² -> '
    [/\u00e2\u20ac\u00a2/g, '•'],     // â€¢ -> •
    [/\u00e2\u20ac\u00a6/g, '...'],   // â€¦ -> ...
    [/\u00e2\u201e\u00a2/g, '™'],     // â„¢ -> ™
    [/\u00c3\u2014/g, '×'],           // Ã— -> ×
    [/\u00c2\u00b0/g, '°'],           // Â° -> °
    [/\u00c2\u00ba/g, '°'],           // Âº -> °
    [/\u00c2\u00ae/g, '®'],           // Â® -> ®
    [/\u00c2\u00b1/g, '±'],           // Â± -> ±
    [/\u00c2\u00b7/g, '·'],           // Â· -> ·
    [/\u00c2\u00a0/g, ' '],           // Â  -> space
    [/\u00c2(?=[°®±·\s])/g, ''],      // Stray Â before symbols/spaces
    // Also handle literal smart quotes / non-breaking spaces for clean consistency
    [/[\u2018\u2019]/g, "'"],
    [/[\u201c\u201d\u2033]/g, '"'],
    [/[\u2013\u2014\u2011]/g, '-'],
    [/[\u00a0\u202f]/g, ' '],
  ];

  for (const [pattern, replacement] of replacements) {
    s = s.replace(pattern, replacement);
  }

  return s;
}

function cleanText(val: SqlValue | undefined): string {
  if (val === null || val === undefined) return '';
  const fixed = fixMojibake(String(val));
  return fixed
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanSingleLine(val: SqlValue | undefined): string {
  return cleanText(val).replace(/\s+/g, ' ').trim();
}

function toNumber(val: SqlValue | undefined, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parse warranty tags such as (01M), (03M), (06M), (01Y), (02Y), (03Y), (05Y), (10Y), (L/W), (N/W).
 */
export function parseWarranty(text: string): { warranty: string | null; warrantyMonths: number | null } {
  const upper = text.toUpperCase();
  const match = upper.match(/\((\d{1,2})([MY])\)|\((L\/W|N\/W)\)/);
  if (!match) {
    return { warranty: null, warrantyMonths: null };
  }

  if (match[1] && match[2]) {
    const num = parseInt(match[1], 10);
    const unit = match[2];
    if (unit === 'M') {
      return {
        warranty: `${num} ${num === 1 ? 'Month' : 'Months'}`,
        warrantyMonths: num,
      };
    }
    if (unit === 'Y') {
      return {
        warranty: `${num} ${num === 1 ? 'Year' : 'Years'}`,
        warrantyMonths: num * 12,
      };
    }
  }

  if (match[3] === 'L/W') {
    return { warranty: 'Lifetime Warranty', warrantyMonths: 120 };
  }
  if (match[3] === 'N/W') {
    return { warranty: 'No Warranty', warrantyMonths: 0 };
  }

  return { warranty: null, warrantyMonths: null };
}

/**
 * State-machine parser for MySQL `INSERT INTO `table` (`col1`, ...) VALUES (...), (...);`
 */
function parseSqlInserts(sql: string): Record<string, RawRow[]> {
  const tables: Record<string, RawRow[]> = {};
  const insertHeaderRegex = /INSERT INTO `([^`]+)`\s*\(([^)]+)\)\s*VALUES\s*/gi;

  let match: RegExpExecArray | null;
  while ((match = insertHeaderRegex.exec(sql)) !== null) {
    const tableName = match[1];
    const columnsRaw = match[2];
    const columns = columnsRaw
      .split(',')
      .map((c) => c.trim().replace(/^`|`$/g, ''));

    if (!tables[tableName]) {
      tables[tableName] = [];
    }

    let i = match.index + match[0].length;
    const len = sql.length;

    while (i < len) {
      // Skip whitespace and commas between tuples
      while (i < len && /[\s,]/.test(sql[i])) {
        i++;
      }

      if (i >= len || sql[i] === ';') {
        break;
      }

      if (sql[i] !== '(') {
        // Unexpected token; advance to avoid infinite loop
        i++;
        continue;
      }

      // Parse one tuple (...)
      i++; // skip '('
      const values: SqlValue[] = [];

      while (i < len) {
        while (i < len && /\s/.test(sql[i])) {
          i++;
        }

        if (sql[i] === ')') {
          i++; // skip ')'
          break;
        }

        if (sql[i] === "'") {
          // Parse single-quoted SQL string
          i++; // skip opening quote
          let str = '';
          while (i < len) {
            const ch = sql[i];
            if (ch === '\\') {
              i++;
              if (i >= len) break;
              const esc = sql[i];
              switch (esc) {
                case 'n':
                  str += '\n';
                  break;
                case 'r':
                  str += '\r';
                  break;
                case 't':
                  str += '\t';
                  break;
                case '0':
                  str += '\0';
                  break;
                case '\\':
                  str += '\\';
                  break;
                case "'":
                  str += "'";
                  break;
                case '"':
                  str += '"';
                  break;
                default:
                  str += esc;
              }
              i++;
            } else if (ch === "'") {
              // Check for doubled quote ''
              if (i + 1 < len && sql[i + 1] === "'") {
                str += "'";
                i += 2;
              } else {
                i++; // closing quote
                break;
              }
            } else {
              str += ch;
              i++;
            }
          }
          values.push(str);
        } else {
          // Parse unquoted token (NULL or number)
          let token = '';
          while (i < len && sql[i] !== ',' && sql[i] !== ')') {
            token += sql[i];
            i++;
          }
          token = token.trim();
          if (token.toUpperCase() === 'NULL') {
            values.push(null);
          } else {
            const num = Number(token);
            values.push(token !== '' && Number.isFinite(num) ? num : token);
          }
        }

        // Skip whitespace after value
        while (i < len && /\s/.test(sql[i])) {
          i++;
        }

        if (sql[i] === ',') {
          i++; // next column
        } else if (sql[i] === ')') {
          i++; // end of tuple
          break;
        }
      }

      if (values.length === columns.length) {
        const row: RawRow = {};
        for (let c = 0; c < columns.length; c++) {
          row[columns[c]] = values[c];
        }
        tables[tableName].push(row);
      } else {
        console.warn(
          `[WARN] Column count mismatch in table "${tableName}": expected ${columns.length}, got ${values.length}`
        );
      }
    }

    insertHeaderRegex.lastIndex = i;
  }

  return tables;
}

function main() {
  if (!fs.existsSync(SQL_PATH)) {
    console.error(`Legacy SQL file not found at: ${SQL_PATH}`);
    process.exit(1);
  }

  console.log(`Reading SQL backup: ${SQL_PATH}`);
  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  const tables = parseSqlInserts(sql);

  console.log('\nParsed tables from SQL:');
  for (const [name, rows] of Object.entries(tables)) {
    console.log(`  - ${name}: ${rows.length} rows`);
  }

  // 1. Customers
  const rawCustomers = tables['customer'] || [];
  const rawCustomerDetails = tables['customer_details'] || [];
  const detailsByCustomerId = new Map<number, RawRow>();
  for (const d of rawCustomerDetails) {
    const cid = toNumber(d.customer_id);
    if (cid > 0) detailsByCustomerId.set(cid, d);
  }

  const customers = rawCustomers.map((c) => {
    const legacyId = toNumber(c.id);
    const detail = detailsByCustomerId.get(legacyId);
    const name = cleanSingleLine(c.name) || 'Unknown Customer';
    const rawEmail = cleanSingleLine(c.email);
    const email = rawEmail && rawEmail.includes('@') ? rawEmail.toLowerCase() : null;
    const phone = cleanSingleLine(c.mobile) || cleanSingleLine(detail?.telephone) || 'N/A';
    const balance = Math.max(0, toNumber(c.balance, 0));

    const addressParts = [
      cleanSingleLine(detail?.address1),
      cleanSingleLine(detail?.address2),
      cleanSingleLine(detail?.city),
      cleanSingleLine(detail?.postal_code),
    ].filter(Boolean);

    return {
      legacyId,
      name,
      email,
      phone,
      address: addressParts.length > 0 ? addressParts.join(', ') : null,
      balance,
      notes: cleanText(detail?.note) || null,
    };
  });

  const customerIdSet = new Set(customers.map((c) => c.legacyId));

  // 2. Products (from `product` table + unique fallback items from `invoice_item` / `estimate_item` if missing)
  const rawProducts = tables['product'] || [];
  const productByNameLower = new Map<string, {
    legacyId: number | null;
    name: string;
    description: string | null;
    price: number;
    costPrice: number | null;
    warranty: string | null;
    warrantyMonths: number | null;
    source: 'product' | 'invoice_item' | 'estimate_item';
  }>();

  for (const p of rawProducts) {
    const name = cleanSingleLine(p.name);
    if (!name) continue;
    const description = cleanText(p.description) || null;
    const price = Math.max(0, toNumber(p.selling_price, 0));
    const buyingPrice = toNumber(p.buying_price, 0);
    const costPrice = buyingPrice > 0 ? buyingPrice : null;
    const parsedWarranty = parseWarranty(`${name} ${description || ''}`);

    const key = name.toLowerCase();
    // Keep latest or higher-priced definition if duplicate names exist in legacy product table
    productByNameLower.set(key, {
      legacyId: toNumber(p.id) || null,
      name,
      description,
      price,
      costPrice,
      warranty: parsedWarranty.warranty,
      warrantyMonths: parsedWarranty.warrantyMonths,
      source: 'product',
    });
  }

  // Index invoice_item and estimate_item
  const rawInvoiceItems = tables['invoice_item'] || [];
  const rawEstimateItems = tables['estimate_item'] || [];

  const registerFallbackProduct = (
    item: RawRow,
    source: 'invoice_item' | 'estimate_item'
  ) => {
    const name = cleanSingleLine(item.name);
    const qty = toNumber(item.qty, 0);
    if (!name || qty <= 0) return;

    const key = name.toLowerCase();
    const existing = productByNameLower.get(key);
    const sellingPrice = Math.max(0, toNumber(item.selling_price, 0));
    const buyingPrice = toNumber(item.buying_price, 0);

    if (!existing) {
      const description = cleanText(item.description) || null;
      const parsedWarranty = parseWarranty(`${name} ${description || ''}`);
      productByNameLower.set(key, {
        legacyId: null,
        name,
        description,
        price: sellingPrice,
        costPrice: buyingPrice > 0 ? buyingPrice : null,
        warranty: parsedWarranty.warranty,
        warrantyMonths: parsedWarranty.warrantyMonths,
        source,
      });
    } else {
      // Update costPrice if missing and item has it
      if (existing.costPrice === null && buyingPrice > 0) {
        existing.costPrice = buyingPrice;
      }
    }
  };

  for (const item of rawInvoiceItems) {
    registerFallbackProduct(item, 'invoice_item');
  }
  for (const item of rawEstimateItems) {
    registerFallbackProduct(item, 'estimate_item');
  }

  const products = Array.from(productByNameLower.values());

  // 3. Invoices + nested items
  const invoiceItemsByInvoiceId = new Map<number, Array<{
    legacyId: number;
    productName: string;
    description: string | null;
    quantity: number;
    buyingPrice: number;
    unitPrice: number;
    tax: number;
    total: number;
    warranty: string | null;
    warrantyMonths: number | null;
  }>>();

  for (const item of rawInvoiceItems) {
    const invId = toNumber(item.invoice_id);
    const productName = cleanSingleLine(item.name);
    const quantity = Math.round(toNumber(item.qty, 0));
    const unitPrice = Math.max(0, toNumber(item.selling_price, 0));
    const buyingPrice = Math.max(0, toNumber(item.buying_price, 0));
    const tax = Math.max(0, toNumber(item.tax, 0));

    if (!invId || !productName || quantity <= 0) continue;

    const description = cleanText(item.description) || null;
    const parsedWarranty = parseWarranty(`${productName} ${description || ''}`);
    const total = Number((quantity * unitPrice + tax).toFixed(2));

    const list = invoiceItemsByInvoiceId.get(invId) || [];
    list.push({
      legacyId: toNumber(item.id),
      productName,
      description,
      quantity,
      buyingPrice,
      unitPrice,
      tax,
      total,
      warranty: parsedWarranty.warranty,
      warrantyMonths: parsedWarranty.warrantyMonths,
    });
    invoiceItemsByInvoiceId.set(invId, list);
  }

  const rawInvoices = tables['invoice'] || [];
  const invoiceNumberCounts = new Map<string, number>();
  const duplicateInvoiceNumbers: string[] = [];
  const orphanInvoiceCustomerIds: number[] = [];

  const invoices = rawInvoices.map((inv) => {
    const legacyId = toNumber(inv.id);
    const baseNumber = cleanSingleLine(inv.invoice_id) || `LEGACY-${legacyId}`;
    const seenCount = (invoiceNumberCounts.get(baseNumber) || 0) + 1;
    invoiceNumberCounts.set(baseNumber, seenCount);

    let invoiceNumber = baseNumber;
    if (seenCount > 1) {
      invoiceNumber = `${baseNumber}-${seenCount}`;
      duplicateInvoiceNumbers.push(`${baseNumber} -> ${invoiceNumber} (legacy id ${legacyId})`);
    }

    const legacyCustomerId = toNumber(inv.customer_id);
    const hasCustomer = customerIdSet.has(legacyCustomerId);
    if (!hasCustomer && legacyCustomerId > 0) {
      orphanInvoiceCustomerIds.push(legacyCustomerId);
    }

    const items = invoiceItemsByInvoiceId.get(legacyId) || [];
    const itemsSubtotal = Number(
      items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0).toFixed(2)
    );
    const itemsTax = Number(
      items.reduce((sum, item) => sum + item.tax, 0).toFixed(2)
    );
    const paidAmountRaw = Math.max(0, toNumber(inv.paid_amount, 0));
    const total = items.length > 0
      ? Number((itemsSubtotal + itemsTax).toFixed(2))
      : Number(paidAmountRaw.toFixed(2));
    const subtotal = items.length > 0 ? itemsSubtotal : total;
    const paidAmount = Number(Math.min(paidAmountRaw, total).toFixed(2));
    const dueAmount = Number(Math.max(0, total - paidAmount).toFixed(2));

    let status: 'FULLPAID' | 'HALFPAY' | 'UNPAID' = 'UNPAID';
    if (dueAmount <= 0 && total > 0) {
      status = 'FULLPAID';
    } else if (paidAmount > 0 && dueAmount > 0) {
      status = 'HALFPAY';
    }

    const date = cleanSingleLine(inv.date) || null;
    const dueDate = cleanSingleLine(inv.due_date) || date;

    const summaryText = cleanText(inv.summary);
    const notesText = cleanText(inv.notes);
    const instructionText = cleanText(inv.instruction);
    const combinedNotes = [summaryText, notesText, instructionText]
      .filter(Boolean)
      .join('\n\n') || null;

    return {
      legacyId,
      invoiceNumber,
      legacyCustomerId: hasCustomer ? legacyCustomerId : null,
      originalCustomerId: legacyCustomerId,
      date,
      dueDate,
      subtotal,
      tax: itemsTax,
      total,
      paidAmount,
      dueAmount,
      status,
      notes: combinedNotes,
      items,
    };
  });

  // 4. Estimates + nested items
  const estimateItemsByEstimateId = new Map<number, Array<{
    legacyId: number;
    description: string;
    productName: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }>>();

  for (const item of rawEstimateItems) {
    const estId = toNumber(item.estimate_id);
    const productName = cleanSingleLine(item.name);
    const descriptionText = cleanText(item.description);
    const quantity = Math.round(toNumber(item.qty, 0));
    const unitPrice = Math.max(0, toNumber(item.selling_price, 0));
    const tax = Math.max(0, toNumber(item.tax, 0));

    if (!estId || (!productName && !descriptionText) || quantity <= 0) continue;

    const description = productName || descriptionText;
    const total = Number((quantity * unitPrice + tax).toFixed(2));
    const list = estimateItemsByEstimateId.get(estId) || [];
    list.push({
      legacyId: toNumber(item.id),
      description,
      productName: productName || descriptionText,
      quantity,
      unitPrice,
      total,
    });
    estimateItemsByEstimateId.set(estId, list);
  }

  const rawEstimates = tables['estimate'] || [];
  const estimateNumberCounts = new Map<string, number>();

  const estimates = rawEstimates.map((est) => {
    const legacyId = toNumber(est.id);
    const baseNumber = cleanSingleLine(est.estimate_id) || `EST-LEGACY-${legacyId}`;
    const seenCount = (estimateNumberCounts.get(baseNumber) || 0) + 1;
    estimateNumberCounts.set(baseNumber, seenCount);
    const estimateNumber = seenCount > 1 ? `${baseNumber}-${seenCount}` : baseNumber;

    const legacyCustomerId = toNumber(est.customer_id);
    const hasCustomer = customerIdSet.has(legacyCustomerId);
    const items = estimateItemsByEstimateId.get(legacyId) || [];
    const subtotal = Number(
      items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0).toFixed(2)
    );
    const grandTotal = Number(
      items.reduce((sum, item) => sum + item.total, 0).toFixed(2)
    );

    const notesParts = [cleanText(est.name), cleanText(est.subhead), cleanText(est.notes)].filter(Boolean);

    return {
      legacyId,
      estimateNumber,
      legacyCustomerId: hasCustomer ? legacyCustomerId : null,
      originalCustomerId: legacyCustomerId,
      date: cleanSingleLine(est.date) || null,
      validityDate: cleanSingleLine(est.due_date) || null,
      subtotal,
      grandTotal,
      notes: notesParts.join('\n\n') || null,
      terms: cleanText(est.instruction) || null,
      items,
    };
  });

  // Write JSON files
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'customers.json'),
    JSON.stringify(customers, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'products.json'),
    JSON.stringify(products, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'invoices.json'),
    JSON.stringify(invoices, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'estimates.json'),
    JSON.stringify(estimates, null, 2),
    'utf8'
  );

  console.log('\n=== Extraction Complete ===');
  console.log(`Output directory: ${OUTPUT_DIR}`);
  console.log(`  customers.json : ${customers.length} records`);
  console.log(`  products.json  : ${products.length} records`);
  console.log(`  invoices.json  : ${invoices.length} records (${invoices.reduce((s, i) => s + i.items.length, 0)} items)`);
  console.log(`  estimates.json : ${estimates.length} records (${estimates.reduce((s, e) => s + e.items.length, 0)} items)`);
  console.log(`  Duplicate invoice numbers resolved: ${duplicateInvoiceNumbers.length}`);
  if (duplicateInvoiceNumbers.length > 0) {
    console.log(`    ${duplicateInvoiceNumbers.join(', ')}`);
  }
  const uniqueOrphans = [...new Set(orphanInvoiceCustomerIds)];
  console.log(`  Orphan invoice customer IDs (mapped to Walk-in): ${uniqueOrphans.length} (${uniqueOrphans.join(', ')})`);
}

main();
