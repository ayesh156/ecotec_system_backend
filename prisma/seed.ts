/**
 * Ecotec Computer Solutions — Safe Database Reset & Seed Script
 * ==============================================================
 * Preserves all existing Shop (System Settings) and User accounts
 * while wiping all transactional and catalog data in strict
 * child-to-parent foreign-key dependency order inside a single
 * Prisma transaction.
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
import { PrismaClient } from '@prisma/client';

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

async function main() {
  console.log('\n=== Ecotec Computer Solutions: Safe Database Reset & Seed ===');

  const defaultShopId = process.env.DEFAULT_SHOP_ID?.trim() || undefined;

  const summary = await prisma.$transaction(async (tx) => {
    // 1. Delete all transactional & catalog records in child -> parent order
    const deleted: Record<string, number> = {};

    // Auth / OTP tokens (does NOT touch User accounts)
    deleted.passwordResetTokens = (await tx.passwordResetToken.deleteMany({})).count;
    deleted.refreshTokens = (await tx.refreshToken.deleteMany({})).count;

    // Invoices & customer payments
    deleted.invoiceItemHistory = (await tx.invoiceItemHistory.deleteMany({})).count;
    deleted.invoiceReminders = (await tx.invoiceReminder.deleteMany({})).count;
    deleted.invoicePayments = (await tx.invoicePayment.deleteMany({})).count;
    deleted.invoiceItems = (await tx.invoiceItem.deleteMany({})).count;
    deleted.customerPayments = (await tx.customerPaymentRecord.deleteMany({})).count;
    deleted.invoices = (await tx.invoice.deleteMany({})).count;

    // Quotations
    deleted.quotationItems = (await tx.quotationItem.deleteMany({})).count;
    deleted.quotations = (await tx.quotation.deleteMany({})).count;

    // Estimates
    deleted.estimateItems = (await tx.estimateItem.deleteMany({})).count;
    deleted.estimates = (await tx.estimate.deleteMany({})).count;

    // GRNs
    deleted.grnReminders = (await tx.gRNReminder.deleteMany({})).count;
    deleted.grnPayments = (await tx.gRNPayment.deleteMany({})).count;
    deleted.grnItems = (await tx.gRNItem.deleteMany({})).count;
    deleted.grns = (await tx.gRN.deleteMany({})).count;

    // Product history & catalog
    deleted.stockMovements = (await tx.stockMovement.deleteMany({})).count;
    deleted.priceHistory = (await tx.priceHistory.deleteMany({})).count;
    deleted.products = (await tx.product.deleteMany({})).count;
    deleted.categories = (await tx.category.deleteMany({})).count;
    deleted.brands = (await tx.brand.deleteMany({})).count;

    // Customers & Suppliers
    deleted.customers = (await tx.customer.deleteMany({})).count;
    deleted.suppliers = (await tx.supplier.deleteMany({})).count;

    // 2. Preserve existing Shop record(s), or create/update Ecotec defaults if none exist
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
      console.log(`Created default Shop: ${targetShop.name} (${targetShop.id})`);
    } else {
      // Preserve existing Shop record ID & settings; backfill missing Ecotec branding fields only
      targetShop = await tx.shop.update({
        where: { id: targetShop.id },
        data: {
          name: targetShop.name || ECOTEC_SHOP_DEFAULTS.name,
          subName: targetShop.subName || ECOTEC_SHOP_DEFAULTS.subName,
          tagline: targetShop.tagline || ECOTEC_SHOP_DEFAULTS.tagline,
          address: targetShop.address || ECOTEC_SHOP_DEFAULTS.address,
          phone: targetShop.phone || ECOTEC_SHOP_DEFAULTS.phone,
          email: targetShop.email || ECOTEC_SHOP_DEFAULTS.email,
          instagram: targetShop.instagram || ECOTEC_SHOP_DEFAULTS.instagram,
          tiktok: targetShop.tiktok || ECOTEC_SHOP_DEFAULTS.tiktok,
          youtube: targetShop.youtube || ECOTEC_SHOP_DEFAULTS.youtube,
          accentColor: targetShop.accentColor || 'emerald',
          themeMode: targetShop.themeMode || 'dark',
        },
      });
    }

    // 3. Preserve all existing User accounts; create fallback ADMIN only if User table is empty
    const existingUsersCount = await tx.user.count();
    let createdFallbackAdmin = false;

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
      createdFallbackAdmin = true;
    }

    const preservedShopsCount = await tx.shop.count();
    const preservedUsersCount = await tx.user.count();

    return {
      deleted,
      preservedShopsCount,
      preservedUsersCount,
      createdFallbackAdmin,
      shopId: targetShop.id,
      shopName: targetShop.name,
    };
  });

  console.log('\n--- Deleted Records Summary ---');
  for (const [table, count] of Object.entries(summary.deleted)) {
    console.log(`  ${table}: ${count}`);
  }

  console.log('\n--- Preserved System & User Records ---');
  console.log(`  Shops preserved: ${summary.preservedShopsCount} (Active: ${summary.shopName} [${summary.shopId}])`);
  console.log(`  Users preserved: ${summary.preservedUsersCount}${summary.createdFallbackAdmin ? ' (created 1 fallback ADMIN)' : ''}`);
  console.log('\n=== Safe Database Reset & Seed Complete ===\n');
}

main()
  .catch((error) => {
    console.error('Database reset/seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
