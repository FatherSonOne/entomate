-- ========================================
-- Migration: let a finished automation run be saved as finished.
-- Date: 2026-12-25
--
-- WorkflowExecutor saves 'completed' and 'cancelled', which this check refused, so the
-- run stayed 'running' until the sweeper marked it "failed: no result after 30 minutes".
-- ========================================

ALTER TABLE public.workflow_executions DROP CONSTRAINT IF EXISTS valid_exec_status;
ALTER TABLE public.workflow_executions ADD CONSTRAINT valid_exec_status
  CHECK (status IN ('idle', 'running', 'success', 'completed', 'failed', 'paused', 'cancelled'));
