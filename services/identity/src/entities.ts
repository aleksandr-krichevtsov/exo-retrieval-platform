import {
  Column,
  CreateDateColumn,
  Entity,
  JoinTable,
  ManyToMany,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** identity.roles — reference table, filled by migration 0005. */
@Entity({ schema: 'identity', name: 'roles' })
export class RoleEntity {
  @PrimaryColumn({ name: 'role_id', type: 'smallint' }) id!: number;
  @Column() code!: string;
  @Column() description!: string;
}

/** identity.users — the only table with personal data. */
@Entity({ schema: 'identity', name: 'users' })
export class UserEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'user_id' }) id!: string;
  @Column() email!: string;
  @Column({ name: 'full_name' }) fullName!: string;
  @Column({ name: 'password_hash', select: false }) passwordHash!: string;
  @Column({ name: 'is_active' }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @ManyToMany(() => RoleEntity, { eager: true })
  @JoinTable({
    name: 'user_roles',
    schema: 'identity',
    joinColumn: { name: 'user_id' },
    inverseJoinColumn: { name: 'role_id' },
  })
  roles!: RoleEntity[];
}
