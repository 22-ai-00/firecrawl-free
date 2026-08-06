import { Request, Response } from "express";
import {
  defaultReadinessChecks,
  runReadinessChecks,
  type ReadinessReport,
} from "../../services/readiness";

export function createReadinessController(
  runChecks = (): Promise<ReadinessReport> =>
    runReadinessChecks(defaultReadinessChecks()),
) {
  return async (_req: Request, res: Response) => {
    const report = await runChecks();
    return res.status(report.status === "ready" ? 200 : 503).json(report);
  };
}

export const readinessController = createReadinessController();
