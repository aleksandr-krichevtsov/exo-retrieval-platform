import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** retrieval.jobs — one retrieval run of one spectrum with one model version. */
@Entity({ schema: 'retrieval', name: 'jobs' })
export class JobEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'job_id' }) id!: string;
  @Column({ name: 'spectrum_id', type: 'uuid' }) spectrumId!: string;
  @Column({ name: 'batch_id', type: 'uuid', nullable: true }) batchId!: string | null;
  @Column({ name: 'model_version_id', type: 'uuid' }) modelVersionId!: string;
  @Column({ name: 'job_status_id', type: 'smallint' }) statusId!: number;
  @Column({ name: 'submitted_at', type: 'timestamptz', default: () => 'now()' }) submittedAt!: Date;
  @Column({ name: 'started_at', type: 'timestamptz', nullable: true }) startedAt!: Date | null;
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true }) finishedAt!: Date | null;
  @Column({ name: 'error_message', type: 'text', nullable: true }) errorMessage!: string | null;
  @Column({ name: 'correlation_id', type: 'uuid', nullable: true }) correlationId!: string | null;
}

export const JobStatus = { queued: 1, running: 2, succeeded: 3, failed: 4 } as const;
export const JOB_STATUS_NAME: Record<number, string> = { 1: 'queued', 2: 'running', 3: 'succeeded', 4: 'failed' };
