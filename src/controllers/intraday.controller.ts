import { Request, Response } from 'express';
import { z } from 'zod';
import { IntradayRunRequest } from '../types/intraday/dto.intraday';
import { PolygonProvider } from '../providers/polygon/PolygonProvider';
import { runIntradayAnalysisUseCase } from '../useCases/runIntradayAnalysisUseCase';

const intradayReqSchema = z.object({
  symbols: z.array(z.string().min(1)).min(1).max(200),
  strategies: z.array(z.enum(['INTRADAY_TREND', 'INTRADAY_PULLBACK', 'INTRADAY_BREAKOUT'])).min(1),
  timeframe: z.literal('15m').optional(),
  //“con qué timestamp/version de datos quiero calcular esto”
  as_of: z
    .object({
      mode: z.literal('LATEST'),
    })
    .optional(),

  options: z
    .object({
      include_evidence: z.boolean().optional(),
      include_failed_reasons: z.boolean().optional(),
      capital_usd: z.number().positive().optional(),
      risk_budget_pct: z.number().positive().max(100).optional(),
      // si todavía lo usás en el usecase, agregalo acá:
      emit_only_valid: z.boolean().optional(),
    })
    .optional(),
});

export async function runIntradayAnalysis(req: Request, res: Response) {
  const parsed = intradayReqSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() });
  }

  const body = parsed.data as IntradayRunRequest;

  const provider = new PolygonProvider();
  const result = await runIntradayAnalysisUseCase(provider, body);
  return res.json(result);
}
