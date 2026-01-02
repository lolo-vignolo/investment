import { Router } from 'express';
import { runSwingAnalysis } from '../controllers/swing.controller';
import { runIntradayAnalysis } from '../controllers/intraday.controller';

export const analysisRouter = Router();

// Swing = MVP
analysisRouter.post('/swing/run', runSwingAnalysis);

// Intraday = privado tuyo
analysisRouter.post('/intraday/run', runIntradayAnalysis);
