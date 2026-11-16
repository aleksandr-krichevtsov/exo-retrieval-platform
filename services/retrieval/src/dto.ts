import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, IsUUID, Length } from 'class-validator';

export class SpectrumDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'planet_a.csv' }) fileName!: string;
  @ApiProperty() checksumSha256!: string;
  @ApiProperty({ example: 'demo-8' }) grid!: string;
  @ApiProperty({ example: 8 }) bins!: number;
  @ApiProperty() uploadedAt!: Date;
}

export class CreateJobDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() spectrumId!: string;
  @ApiProperty({ format: 'uuid', description: 'A model version that passed its calibration report' }) @IsUUID() modelVersionId!: string;
}

export class CreateBatchDto {
  @ApiProperty({ example: 'Survey 2026-11' }) @IsString() @Length(1, 120) label!: string;
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 1000 }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID('all', { each: true }) spectrumIds!: string[];
  @ApiProperty({ format: 'uuid' }) @IsUUID() modelVersionId!: string;
}

export class JobDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) spectrumId!: string;
  @ApiPropertyOptional({ format: 'uuid' }) batchId?: string;
  @ApiProperty({ format: 'uuid' }) modelVersionId!: string;
  @ApiProperty({ enum: ['queued', 'running', 'succeeded', 'failed'] }) status!: string;
  @ApiProperty() submittedAt!: Date;
  @ApiPropertyOptional() startedAt?: Date;
  @ApiPropertyOptional() finishedAt?: Date;
  @ApiPropertyOptional({ description: 'Why the job failed' }) error?: string;
}

export class BatchDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() label!: string;
  @ApiProperty() submittedAt!: Date;
  @ApiProperty() jobsTotal!: number;
  @ApiProperty() jobsSucceeded!: number;
  @ApiProperty() jobsFailed!: number;
  @ApiProperty() jobsOpen!: number;
}
