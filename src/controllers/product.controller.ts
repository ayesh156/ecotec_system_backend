import { Request, Response, NextFunction } from 'express';
import { productService } from '../services/product.service';
import { getShopId } from '../lib/shopId';
import { AuthRequest } from '../types/express';

/**
 * Normalizes product data to guarantee numeric type safety in JSON responses.
 * Prisma Decimal fields serialize to strings by default; this ensures price,
 * costPrice, stock, and lowStockThreshold are returned as numeric values.
 */
export const normalizeProductResponse = (product: any) => {
  if (!product) return product;
  return {
    ...product,
    price: product.price !== null && product.price !== undefined ? Number(product.price) : 0,
    costPrice: product.costPrice !== null && product.costPrice !== undefined ? Number(product.costPrice) : null,
    stock: product.stock !== null && product.stock !== undefined ? Number(product.stock) : 0,
    lowStockThreshold: product.lowStockThreshold !== null && product.lowStockThreshold !== undefined ? Number(product.lowStockThreshold) : 10,
    profitMargin: product.profitMargin !== null && product.profitMargin !== undefined ? Number(product.profitMargin) : null,
    warrantyMonths: product.warrantyMonths !== null && product.warrantyMonths !== undefined ? Number(product.warrantyMonths) : null,
  };
};

/**
 * Normalizes request payload fields originating from FormData to ensure
 * all numeric properties are explicitly cast BEFORE reaching Prisma.
 */
const parseProductInput = (body: any) => {
  const data = { ...body };
  if (data.price !== undefined && data.price !== null && data.price !== '') {
    data.price = parseFloat(data.price);
  }
  if (data.costPrice !== undefined && data.costPrice !== null && data.costPrice !== '') {
    data.costPrice = parseFloat(data.costPrice);
  }
  if (data.stock !== undefined && data.stock !== null && data.stock !== '') {
    data.stock = parseInt(data.stock, 10);
  }
  if (data.lowStockThreshold !== undefined && data.lowStockThreshold !== null && data.lowStockThreshold !== '') {
    data.lowStockThreshold = parseInt(data.lowStockThreshold, 10);
  }
  if (data.warrantyMonths !== undefined && data.warrantyMonths !== null && data.warrantyMonths !== '') {
    data.warrantyMonths = parseInt(data.warrantyMonths, 10);
  }
  return data;
};

export const getAllProducts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const { search, categoryId, brandId, page, limit, lowStock, sortBy, sortOrder } = req.query;

    const result = await productService.getAll(shopId, {
      search: typeof search === 'string' ? search : undefined,
      categoryId: typeof categoryId === 'string' ? categoryId : undefined,
      brandId: typeof brandId === 'string' ? brandId : undefined,
      page: page ? Math.max(1, parseInt(page as string) || 1) : 1,
      limit: limit ? Math.min(2000, Math.max(1, parseInt(limit as string) || 1000)) : 1000,
      lowStock: lowStock === 'true',
      sortBy: typeof sortBy === 'string' ? sortBy : 'createdAt',
      sortOrder: (sortOrder as 'asc' | 'desc') || 'desc',
    });

    res.json({ 
      success: true, 
      data: result.data.map(normalizeProductResponse), 
      pagination: result.pagination 
    });
  } catch (error) {
    next(error);
  }
};

export const getProductById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const product = await productService.getById(shopId, req.params.id);
    res.json({ success: true, data: normalizeProductResponse(product) });
  } catch (error) {
    next(error);
  }
};

export const createProduct = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const normalizedBody = parseProductInput(req.body);
    const product = await productService.create(shopId, normalizedBody);
    res.status(201).json({ success: true, data: normalizeProductResponse(product) });
  } catch (error) {
    next(error);
  }
};

export const updateProduct = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const normalizedBody = parseProductInput(req.body);
    const product = await productService.update(shopId, req.params.id, normalizedBody);
    res.json({ success: true, data: normalizeProductResponse(product) });
  } catch (error) {
    next(error);
  }
};

export const deleteProduct = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    await productService.remove(shopId, req.params.id);
    res.json({ success: true, message: 'Product deleted successfully' });
  } catch (error) {
    next(error);
  }
};

export const updateProductStock = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const { quantity, type, notes } = req.body;
    const result = await productService.adjustStock(shopId, req.params.id, {
      quantity: Number(quantity),
      type: type === 'IN' ? 'IN' : 'OUT',
      notes,
      createdBy: req.user?.id,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

export const getProductMovements = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const result = await productService.getProductMovements(shopId, req.params.id);
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

// Controller to return product sales history via ProductService
export const getProductSalesHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const { id } = req.params;
    const page = req.query.page ? Math.max(1, parseInt(req.query.page as string) || 1) : 1;
    const limit = req.query.limit ? Math.min(2000, Math.max(1, parseInt(req.query.limit as string) || 1000)) : 1000;

    const result = await productService.getSalesHistory(shopId, id, page, limit);

    res.json({
      success: true,
      data: result.items,
      stats: result.stats,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

// Return price history records
export const getProductPriceHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const result = await productService.getPriceHistory(shopId, req.params.id);
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};