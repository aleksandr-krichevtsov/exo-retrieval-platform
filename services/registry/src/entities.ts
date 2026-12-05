import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** registry.results — one stored retrieval result (migrations 0004, 0009). */
@Entity({ schema: 'registry', name: 'results' })
export class ResultEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'result_id' }) id!: string;
  @Column({ name: 'job_id', type: 'uuid' }) jobId!: string;
  @Column({ name: 'owner_user_id', type: 'uuid' }) ownerUserId!: string;
  @Column({ name: 'model_version_id', type: 'uuid' }) modelVersionId!: string;
  @Column({ name: 'is_in_distribution', type: 'boolean' }) isInDistribution!: boolean;
  @Column({ name: 'ood_score', type: 'double precision' }) oodScore!: number;
  @Column({ name: 'ood_threshold', type: 'double precision', nullable: true }) oodThreshold!: number | null;
  @Column({ name: 'ood_reason', type: 'text', nullable: true }) oodReason!: string | null;
  /** registry.visibilities: 1 private, 2 shared, 3 public. */
  @Column({ name: 'visibility_id', type: 'smallint' }) visibilityId!: number;
  @Column({ name: 'public_identifier', type: 'text', nullable: true }) publicIdentifier!: string | null;
  @Column({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  /** Set by the database trigger when the result is shared. */
  @Column({ name: 'shared_at', type: 'timestamptz', nullable: true }) sharedAt!: Date | null;
}
