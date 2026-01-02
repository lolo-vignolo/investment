import { Request, Response } from 'express';
import { z } from 'zod';
import { SwingRunRequest } from '../types/dto.swing';
import { PolygonProvider } from '../providers/polygon/PolygonProvider';
import { runSwingAnalysisUseCase } from '../useCases/runSwingAnalysisUseCase';

const swingReqSchema = z.object({
  symbols: z.array(z.string().min(1)).min(1).max(200),
  strategies: z.array(z.enum(['TREND_STABLE', 'PULLBACK_TREND', 'BREAKOUT_CONFIRMED'])).min(1),

  // opcional: defaults (si lo querés obligatorio, sacale .optional())
  timeframes: z
    .object({
      primary: z.enum(['1d']).optional(),
      secondary: z.enum(['15m']).optional(),
    })
    .optional(),

  as_of: z
    .object({
      mode: z.literal('LATEST'),
    })
    .optional(),

  options: z
    .object({
      include_evidence: z.boolean().optional(),
      include_failed_reasons: z.boolean().optional(),
      max_signals_per_symbol: z.number().int().min(1).max(3).optional(),
    })
    .optional(),
});

export async function runSwingAnalysis(req: Request, res: Response) {
  const parsed = swingReqSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() });
  }

  const body = parsed.data as SwingRunRequest;

  const provider = new PolygonProvider();

  const result = await runSwingAnalysisUseCase(provider, body);
  return res.json(result);
}
