import { Column, Entity, PrimaryColumn } from 'typeorm';

/** catalog.parameters — atmospheric parameters a model can retrieve (reference table, migration 0002). */
@Entity({ schema: 'catalog', name: 'parameters' })
export class ParameterEntity {
  @PrimaryColumn({ name: 'parameter_id', type: 'smallint' }) id!: number;
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) unit!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
}
