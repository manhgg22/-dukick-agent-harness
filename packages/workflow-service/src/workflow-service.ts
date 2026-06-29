import { promises as fs } from 'node:fs';
import path from 'node:path';
import { nowIso } from '@dukick/shared';

/** AI DevKit-style phase docs per task:
 *  Requirements → Design → Planning → Implementation → Testing → Review.
 *
 *  MVP: stores a JSON file per task with a note per phase. Intentionally small;
 *  not on the critical path of the agent harness flow. */

export const PHASES = [
  'requirements',
  'design',
  'planning',
  'implementation',
  'testing',
  'review',
] as const;
export type Phase = (typeof PHASES)[number];

export interface PhaseNote {
  phase: Phase;
  note: string;
  updatedAt: string;
}
export interface WorkflowDoc {
  taskId: string;
  phases: Record<Phase, PhaseNote>;
}

export class WorkflowService {
  constructor(private dir: string) {}

  static async init(dir: string): Promise<WorkflowService> {
    await fs.mkdir(dir, { recursive: true });
    return new WorkflowService(dir);
  }

  private file(taskId: string): string {
    return path.join(this.dir, `${taskId}.workflow.json`);
  }

  async get(taskId: string): Promise<WorkflowDoc> {
    try {
      const raw = await fs.readFile(this.file(taskId), 'utf8');
      return JSON.parse(raw) as WorkflowDoc;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return this.emptyDoc(taskId);
      throw e;
    }
  }

  async setNote(taskId: string, phase: Phase, note: string): Promise<WorkflowDoc> {
    const doc = await this.get(taskId);
    doc.phases[phase] = { phase, note, updatedAt: nowIso() };
    await fs.writeFile(this.file(taskId), JSON.stringify(doc, null, 2), 'utf8');
    return doc;
  }

  private emptyDoc(taskId: string): WorkflowDoc {
    const phases = {} as Record<Phase, PhaseNote>;
    for (const p of PHASES) phases[p] = { phase: p, note: '', updatedAt: nowIso() };
    return { taskId, phases };
  }
}