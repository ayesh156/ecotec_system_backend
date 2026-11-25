import { Request, Response, NextFunction } from 'express';
import { estimateService, generateEstimateNumber } from '../services/estimate.service';
import { toJSON } from '../lib/serializer';
import { getShopId } from '../lib/shopId';
import { AppError } from '../middleware/errorHandler';
import { AuthRequest } from '../types/express';

export const getNextEstimateNumber = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    if (!shopId) throw new AppError('User is not associated with any shop', 403);
    const number = await generateEstimateNumber(shopId);
    res.json({ success: true, data: { number } });
  } catch (error) { next(error); }
};

export const getAllEstimates = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = getShopId();
    const { page, limit, status, customerId, startDate, endDate, search, sortBy, sortOrder } = req.query;
    const result = await estimateService.getAll(shopId, {
      page: page ? Math.max(1, parseInt(page as string) || 1) : 1,
      limit: limit ? Math.min(2000, Math.max(1, parseInt(limit as string) || 1000)) : 1000,
      status: typeof status === 'string' ? status : undefined,
      customerId: typeof customerId === 'string' ? customerId : undefined,
      startDate: typeof startDate === 'string' ? startDate : undefined,
      endDate: typeof endDate === 'string' ? endDate : undefined,
      search: typeof search === 'string' ? search : undefined,
      sortBy: typeof sortBy === 'string' ? sortBy : 'createdAt',
      sortOrder: (sortOrder as 'asc' | 'desc') || 'desc',
    });
    res.json({ success: true, data: toJSON(result.data), pagination: result.pagination });
  } catch (error) { next(error); }
};

export const getEstimateById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const estimate = await estimateService.getById(getShopId(), req.params.id);
    res.json({ success: true, data: toJSON(estimate) });
  } catch (error) { next(error); }
};

export const createEstimate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const estimate = await estimateService.create(getShopId(), req.user?.id, req.body);
    res.status(201).json({ success: true, message: 'Estimate created successfully', data: toJSON(estimate) });
  } catch (error) { next(error); }
};

export const updateEstimate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const estimate = await estimateService.update(getShopId(), req.params.id, req.body);
    res.json({ success: true, message: 'Estimate updated successfully', data: toJSON(estimate) });
  } catch (error) { next(error); }
};

export const deleteEstimate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await estimateService.remove(getShopId(), req.params.id);
    res.json({ success: true, message: 'Estimate deleted successfully' });
  } catch (error) { next(error); }
};

export const convertEstimateToQuotation = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const result = await estimateService.convertToQuotation(getShopId(), req.user?.id, req.params.id);
    res.status(201).json({ success: true, message: 'Estimate converted to quotation successfully', data: toJSON(result) });
  } catch (error) { next(error); }
};

export const convertEstimateToInvoice = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const result = await estimateService.convertToInvoice(getShopId(), req.user?.id, req.params.id);
    res.status(201).json({ success: true, message: 'Estimate converted to invoice successfully', data: toJSON(result) });
  } catch (error) { next(error); }
};

export const getEstimateStats = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await estimateService.getStats(getShopId());
    res.json({ success: true, data: toJSON(data) });
  } catch (error) { next(error); }
};