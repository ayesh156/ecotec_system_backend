/**
 * Ecotec Computer Solutions — Legacy Data Migration & Seed Script
 * ===============================================================
 * 1. Preserves all existing Shop (System Settings) and User accounts.
 * 2. Safely clears all transactional & catalog tables in child-to-parent order.
 * 3. Imports cleaned legacy JSON data from `backend/prisma/legacy-data/`:
 *    - customers.json -> Customer
 *    - products.json  -> Product
 *    - invoices.json  -> Invoice, InvoiceItem, InvoicePayment (+ updates Customer stats)
 *    - estimates.json -> Estimate, EstimateItem
 *
 * Usage:
 *   npx prisma db seed
 *   # or:
 *   npx tsx prisma/seed.ts
 */

import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import * as bcrypt from 'bcrypt';
import { PrismaClient, Prisma } from '@prisma/client';

const envPaths = [
  path.join(process.cwd(), '.env'),
  path.join(process.cwd(), 'backend', '.env'),
  path.resolve(__dirname, '../.env'),
];

for (const envPath of envPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    break;
  }
}

const prisma = new PrismaClient();
const LEGACY_DATA_DIR = path.resolve(__dirname, 'legacy-data');

const ECOTEC_SHOP_DEFAULTS = {
  name: 'Ecotec Computer Solutions',
  slug: 'ecotec-computer-solutions',
  subName: 'Computer Solutions',
  tagline: 'Your Ultimate Tech Destination',
  description: 'Your trusted partner for computer solutions',
  address: 'No.09, Mulatiyana Junction, Mulatiyana, Matara, Sri Lanka, 81071',
  phone: '071 145 3382',
  email: 'ecoteccomputersolutions@gmail.com',
  website: 'https://ecotec.ecosystemlk.app',
  instagram: 'ecoteccomputersolutions',
  tiktok: '@ecoteccomputersolutions',
  youtube: '@ecoteccomputersolutions',
  currency: 'LKR',
  taxRate: 0,
  themeMode: 'dark',
  accentColor: 'emerald',
};

const FALLBACK_ADMIN = {
  email: 'ecoteccomputersolutions@gmail.com',
  password: process.env.SEED_ADMIN_PASSWORD || 'Admin@1234',
  name: 'System Admin',
};

interface LegacyCustomer {
  legacyId: number;
  name: string;
  email: string | null;
  phone: string;
  address: string | null;
  balance: number;
  notes: string | null;
}

interface LegacyProduct {
  legacyId: number | null;
  name: string;
  description: string | null;
  price: number;
  costPrice: number | null;
  warranty: string | null;
  warrantyMonths: number | null;
  source: string;
}

interface LegacyInvoiceItem {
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
}

interface LegacyInvoice {
  legacyId: number;
  invoiceNumber: string;
  legacyCustomerId: number | null;
  originalCustomerId: number;
  date: string | null;
  dueDate: string | null;
  subtotal: number;
  tax: number;
  total: number;
  paidAmount: number;
  dueAmount: number;
  status: 'FULLPAID' | 'HALFPAY' | 'UNPAID';
  notes: string | null;
  items: LegacyInvoiceItem[];
}

interface LegacyEstimateItem {
  legacyId: number;
  description: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

interface LegacyEstimate {
  legacyId: number;
  estimateNumber: string;
  legacyCustomerId: number | null;
  originalCustomerId: number;
  date: string | null;
  validityDate: string | null;
  subtotal: number;
  grandTotal: number;
  notes: string | null;
  terms: string | null;
  items: LegacyEstimateItem[];
}

function readJson<T>(filename: string): T {
  const filePath = path.join(LEGACY_DATA_DIR, filename);
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Missing legacy data file: ${filePath}. Run "npx tsx prisma/extract-legacy-data.ts" first.`
    );
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function truncate(val: string | null | undefined, maxLen = 191): string | null {
  if (!val) return null;
  if (val.length <= maxLen) return val;
  return val.slice(0, maxLen - 3) + '...';
}

function parseDateSafe(dateStr: string | null | undefined, fallback: Date): Date {
  if (!dateStr) return fallback;
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

async function main() {
  console.log('\n=== Ecotec Computer Solutions: Legacy Migration & Seed ===');

  const legacyCustomers = readJson<LegacyCustomer[]>('customers.json');
  const legacyProducts = readJson<LegacyProduct[]>('products.json');
  const legacyInvoices = readJson<LegacyInvoice[]>('invoices.json');
  const legacyEstimates = readJson<LegacyEstimate[]>('estimates.json');

  const defaultShopId = process.env.DEFAULT_SHOP_ID?.trim() || undefined;

  // Step A: Clear transactional & catalog tables while preserving Shop and User
  const clearResult = await prisma.$transaction(
    async (tx) => {
      const deleted: Record<string, number> = {};

      deleted.invoiceItemHistory = (await tx.invoiceItemHistory.deleteMany({})).count;
      deleted.invoiceReminders = (await tx.invoiceReminder.deleteMany({})).count;
      deleted.invoicePayments = (await tx.invoicePayment.deleteMany({})).count;
      deleted.invoiceItems = (await tx.invoiceItem.deleteMany({})).count;
      deleted.invoices = (await tx.invoice.deleteMany({})).count;
      deleted.customerPayments = (await tx.customerPaymentRecord.deleteMany({})).count;

      deleted.quotationItems = (await tx.quotationItem.deleteMany({})).count;
      deleted.quotations = (await tx.quotation.deleteMany({})).count;

      deleted.estimateItems = (await tx.estimateItem.deleteMany({})).count;
      deleted.estimates = (await tx.estimate.deleteMany({})).count;

      deleted.grnReminders = (await tx.gRNReminder.deleteMany({})).count;
      deleted.grnPayments = (await tx.gRNPayment.deleteMany({})).count;
      deleted.grnItems = (await tx.gRNItem.deleteMany({})).count;
      deleted.grns = (await tx.gRN.deleteMany({})).count;

      deleted.stockMovements = (await tx.stockMovement.deleteMany({})).count;
      deleted.priceHistory = (await tx.priceHistory.deleteMany({})).count;
      deleted.products = (await tx.product.deleteMany({})).count;
      deleted.categories = (await tx.category.deleteMany({})).count;
      deleted.brands = (await tx.brand.deleteMany({})).count;

      deleted.customers = (await tx.customer.deleteMany({})).count;
      deleted.suppliers = (await tx.supplier.deleteMany({})).count;

      // Preserve active Shop or create default
      let targetShop = defaultShopId
        ? await tx.shop.findUnique({ where: { id: defaultShopId } })
        : await tx.shop.findFirst();

      if (!targetShop) {
        targetShop = await tx.shop.create({
          data: {
            ...(defaultShopId && { id: defaultShopId }),
            ...ECOTEC_SHOP_DEFAULTS,
            isActive: true,
            reminderEnabled: true,
            grnReminderEnabled: true,
            hiddenSections: [],
            adminHiddenSections: [],
          },
        });
      }

      // Preserve existing Users; create fallback ADMIN only if User table is empty
      const existingUsersCount = await tx.user.count();
      if (existingUsersCount === 0) {
        const hashedPassword = await bcrypt.hash(FALLBACK_ADMIN.password, 10);
        await tx.user.create({
          data: {
            email: FALLBACK_ADMIN.email,
            password: hashedPassword,
            name: FALLBACK_ADMIN.name,
            role: 'ADMIN',
            shopId: targetShop.id,
            isActive: true,
          },
        });
      }

      const firstUser = await tx.user.findFirst({
        where: { shopId: targetShop.id },
        orderBy: { createdAt: 'asc' },
      });

      return {
        deleted,
        shopId: targetShop.id,
        shopName: targetShop.name,
        defaultUserId: firstUser?.id || null,
        preservedShopsCount: await tx.shop.count(),
        preservedUsersCount: await tx.user.count(),
      };
    },
    { timeout: 60000, maxWait: 10000 }
  );

  const shopId = clearResult.shopId;
  console.log(`Active Shop: ${clearResult.shopName} (${shopId})`);
  console.log(
    `Preserved ${clearResult.preservedShopsCount} Shop(s) and ${clearResult.preservedUsersCount} User(s)`
  );

  // Step B: Import Customers
  const customerMap = new Map<number, { id: string; name: string }>();
  for (const c of legacyCustomers) {
    const balance = new Prisma.Decimal(c.balance.toFixed(2));
    const created = await prisma.customer.create({
      data: {
        name: truncate(c.name, 191) || 'Unknown Customer',
        email: truncate(c.email, 191),
        phone: truncate(c.phone, 191) || 'N/A',
        address: truncate(c.address, 191),
        notes: c.notes,
        creditBalance: balance,
        creditStatus: c.balance > 0 ? 'ACTIVE' : 'CLEAR',
        shopId,
      },
      select: { id: true, name: true },
    });
    customerMap.set(c.legacyId, created);
  }
  console.log(`Imported ${customerMap.size} customers.`);

  // Step C: Import Products
  const productMap = new Map<string, string>();
  let importedProducts = 0;
  for (const p of legacyProducts) {
    const name = truncate(p.name, 191);
    if (!name) continue;
    const created = await prisma.product.create({
      data: {
        name,
        description: p.description,
        price: new Prisma.Decimal(p.price.toFixed(2)),
        costPrice: p.costPrice !== null ? new Prisma.Decimal(p.costPrice.toFixed(2)) : null,
        stock: 0,
        barcode: null,
        warranty: truncate(p.warranty, 191),
        warrantyMonths: p.warrantyMonths,
        isActive: true,
        shopId,
      },
      select: { id: true, name: true },
    });
    productMap.set(name.toLowerCase(), created.id);
    importedProducts++;
  }
  console.log(`Imported ${importedProducts} products.`);

  // Step D: Import Invoices, InvoiceItems, and InvoicePayments
  let importedInvoices = 0;
  let importedInvoiceItems = 0;
  let importedInvoicePayments = 0;
  let orphanInvoicesCount = 0;

  const customerStats = new Map<
    string,
    { totalSpent: number; totalOrders: number; lastPurchase: Date | null }
  >();

  const now = new Date();
  for (const inv of legacyInvoices) {
    const mappedCustomer =
      inv.legacyCustomerId !== null ? customerMap.get(inv.legacyCustomerId) : undefined;
    if (!mappedCustomer) {
      orphanInvoicesCount++;
    }

    const invoiceDate = parseDateSafe(inv.date, now);
    const dueDate = parseDateSafe(inv.dueDate, invoiceDate);

    const createdInvoice = await prisma.invoice.create({
      data: {
        invoiceNumber: truncate(inv.invoiceNumber, 191) || `LEGACY-${inv.legacyId}`,
        shopId,
        customerId: mappedCustomer?.id || null,
        customerName: mappedCustomer?.name || 'Walk-in Customer',
        subtotal: new Prisma.Decimal(inv.subtotal.toFixed(2)),
        tax: new Prisma.Decimal(inv.tax.toFixed(2)),
        discount: new Prisma.Decimal(0),
        total: new Prisma.Decimal(inv.total.toFixed(2)),
        paidAmount: new Prisma.Decimal(inv.paidAmount.toFixed(2)),
        dueAmount: new Prisma.Decimal(inv.dueAmount.toFixed(2)),
        status: inv.status,
        date: invoiceDate,
        dueDate,
        paymentMethod: inv.paidAmount > 0 ? 'CASH' : null,
        salesChannel: 'ON_SITE',
        notes: truncate(inv.notes, 191),
        createdById: clearResult.defaultUserId,
        items: {
          create: inv.items.map((item) => {
            const pName = truncate(item.productName, 191) || 'Item';
            const productId = productMap.get(pName.toLowerCase()) || null;
            const warrantyDueDate =
              item.warrantyMonths && item.warrantyMonths > 0
                ? addMonths(invoiceDate, item.warrantyMonths)
                : null;
            return {
              productId,
              productName: pName,
              quantity: item.quantity,
              unitPrice: new Prisma.Decimal(item.unitPrice.toFixed(2)),
              originalPrice: new Prisma.Decimal(item.unitPrice.toFixed(2)),
              discount: new Prisma.Decimal(0),
              total: new Prisma.Decimal(item.total.toFixed(2)),
              warranty: truncate(item.warranty, 191),
              warrantyDueDate,
            };
          }),
        },
        ...(inv.paidAmount > 0 && {
          payments: {
            create: {
              amount: new Prisma.Decimal(inv.paidAmount.toFixed(2)),
              paymentMethod: 'CASH',
              paymentDate: invoiceDate,
              notes: 'Migrated from legacy system',
              recordedById: clearResult.defaultUserId,
            },
          },
        }),
      },
      select: { id: true },
    });

    if (createdInvoice) {
      importedInvoices++;
      importedInvoiceItems += inv.items.length;
      if (inv.paidAmount > 0) importedInvoicePayments++;
    }

    if (mappedCustomer) {
      const prev = customerStats.get(mappedCustomer.id) || {
        totalSpent: 0,
        totalOrders: 0,
        lastPurchase: null,
      };
      prev.totalSpent += inv.total;
      prev.totalOrders += 1;
      if (!prev.lastPurchase || invoiceDate > prev.lastPurchase) {
        prev.lastPurchase = invoiceDate;
      }
      customerStats.set(mappedCustomer.id, prev);
    }
  }

  // Recalculate Customer stats
  for (const [customerId, stats] of customerStats.entries()) {
    await prisma.customer.update({
      where: { id: customerId },
      data: {
        totalSpent: new Prisma.Decimal(stats.totalSpent.toFixed(2)),
        totalOrders: stats.totalOrders,
        lastPurchase: stats.lastPurchase,
      },
    });
  }

  console.log(
    `Imported ${importedInvoices} invoices, ${importedInvoiceItems} invoice items, ${importedInvoicePayments} payments.`
  );

  // Step E: Import Estimates & EstimateItems
  let importedEstimates = 0;
  let importedEstimateItems = 0;
  let skippedOrphanEstimates = 0;

  for (const est of legacyEstimates) {
    const mappedCustomer =
      est.legacyCustomerId !== null ? customerMap.get(est.legacyCustomerId) : undefined;
    if (!mappedCustomer) {
      skippedOrphanEstimates++;
      continue;
    }

    const createdAt = parseDateSafe(est.date, now);
    const validityDate = est.validityDate ? parseDateSafe(est.validityDate, createdAt) : null;

    await prisma.estimate.create({
      data: {
        estimateNumber: truncate(est.estimateNumber, 191) || `EST-LEGACY-${est.legacyId}`,
        shopId,
        customerId: mappedCustomer.id,
        status: 'SENT',
        subtotal: new Prisma.Decimal(est.subtotal.toFixed(2)),
        discountTotal: new Prisma.Decimal(0),
        taxTotal: new Prisma.Decimal(0),
        grandTotal: new Prisma.Decimal(est.grandTotal.toFixed(2)),
        notes: est.notes,
        terms: est.terms,
        validityDate,
        createdAt,
        createdById: clearResult.defaultUserId,
        items: {
          create: est.items.map((item) => {
            const pName = truncate(item.productName, 191) || 'Item';
            const productId = productMap.get(pName.toLowerCase()) || null;
            return {
              itemType: 'PRODUCT',
              productId,
              description: truncate(item.description, 191) || pName,
              quantity: item.quantity,
              unitPrice: new Prisma.Decimal(item.unitPrice.toFixed(2)),
              discount: new Prisma.Decimal(0),
              total: new Prisma.Decimal(item.total.toFixed(2)),
            };
          }),
        },
      },
    });
    importedEstimates++;
    importedEstimateItems += est.items.length;
  }

  // Final DB verification counts
  const finalCounts = {
    shops: await prisma.shop.count(),
    users: await prisma.user.count(),
    customers: await prisma.customer.count(),
    products: await prisma.product.count(),
    invoices: await prisma.invoice.count(),
    invoiceItems: await prisma.invoiceItem.count(),
    invoicePayments: await prisma.invoicePayment.count(),
    estimates: await prisma.estimate.count(),
    estimateItems: await prisma.estimateItem.count(),
  };

  console.log('\n=== Migration Summary Report ===');
  console.log(`  Preserved Shops           : ${finalCounts.shops}`);
  console.log(`  Preserved Users           : ${finalCounts.users}`);
  console.log(`  Customers                 : ${finalCounts.customers}`);
  console.log(`  Products                  : ${finalCounts.products}`);
  console.log(`  Invoices                  : ${finalCounts.invoices} (Walk-in/Orphan: ${orphanInvoicesCount})`);
  console.log(`  Invoice Items             : ${finalCounts.invoiceItems}`);
  console.log(`  Invoice Payments          : ${finalCounts.invoicePayments}`);
  console.log(`  Estimates                 : ${finalCounts.estimates} (Skipped orphan: ${skippedOrphanEstimates})`);
  console.log(`  Estimate Items            : ${finalCounts.estimateItems}`);
  console.log('=== Legacy Migration Complete ===\n');
}

main()
  .catch((error) => {
    console.error('Database migration/seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
