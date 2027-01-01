import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class ParameterValueDto {
  @ApiProperty({ description: 'Parameter ID (`GET /api/catalog/parameters`).' }) @IsInt() parameterId!: number;
  @ApiProperty({ description: 'Median of the posterior.' }) @IsNumber() median!: number;
  @ApiProperty({ description: 'Lower end of the 68 % credible interval.' }) @IsNumber() ci68Low!: number;
  @ApiProperty({ description: 'Upper end of the 68 % credible interval.' }) @IsNumber() ci68High!: number;
  @ApiProperty({ description: 'Lower end of the 95 % credible interval.' }) @IsNumber() ci95Low!: number;
  @ApiProperty({ description: 'Upper end of the 95 % credible interval.' }) @IsNumber() ci95High!: number;
}

export class ProvenanceDto {
  @ApiProperty({ description: 'SHA-256 of the input spectrum file.' })
  @Matches(/^[0-9a-f]{64}$/)
  spectrumSha256!: string;
  @ApiProperty({ description: 'Source of the input spectrum, as stated at upload (US-5.1).' })
  @IsString()
  @Length(1, 200)
  spectrumSource!: string;
  @ApiProperty({ description: 'Reduction pipeline of the input spectrum, as stated at upload (US-5.1).' })
  @IsString()
  @Length(1, 200)
  reductionPipeline!: string;
  @ApiPropertyOptional({ description: 'Target (planet) name of the input spectrum, if given.' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  targetName?: string;
  @ApiProperty({ description: 'SHA-256 of the model file used.' })
  @Matches(/^[0-9a-f]{64}$/)
  modelArtifactSha256!: string;
  @ApiProperty({ format: 'uuid', description: 'Training dataset version of the model.' })
  @IsUUID()
  datasetVersionId!: string;
  @ApiProperty({
    description: 'Version of the inference software; `stub-…` marks placeholder values of the inference stub.',
  })
  @IsString()
  @Length(1, 60)
  softwareVersion!: string;
  @ApiProperty({ description: 'Start of the run (ISO 8601, UTC).' }) @IsDateString() activityStartedAt!: string;
  @ApiProperty({ description: 'End of the run (ISO 8601, UTC).' }) @IsDateString() activityEndedAt!: string;
  // Optional in the answers: public result pages leave it out. Still required when a result is stored (no @IsOptional).
  @ApiPropertyOptional({ format: 'uuid', description: 'User who started the run; omitted on public result pages' })
  @IsUUID()
  agentUserId!: string;
  @ApiProperty({ description: 'Service that ran the retrieval.' }) @IsString() @Length(1, 60) agentService!: string;
}

/** Sent by the retrieval service when a job has finished (internal endpoint). */
export class CreateResultDto {
  @ApiProperty({ format: 'uuid', description: 'Job that produced the result; one result per job.' })
  @IsUUID()
  jobId!: string;
  @ApiProperty({ format: 'uuid', description: 'User who owns the spectrum and the result.' })
  @IsUUID()
  ownerUserId!: string;
  @ApiProperty({ format: 'uuid', description: 'Model version used.' }) @IsUUID() modelVersionId!: string;
  @ApiProperty({ description: 'Reliability flag: false = unusual input.' }) @IsBoolean() isInDistribution!: boolean;
  @ApiProperty({ description: 'Distance of the input from the training data.' }) @IsNumber() @Min(0) oodScore!: number;
  @ApiPropertyOptional({ description: 'Threshold of the score used for this run' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  oodThreshold?: number;
  @ApiPropertyOptional({ description: 'Why the input was flagged.' })
  @IsOptional()
  @IsString()
  @Length(1, 300)
  oodReason?: string;
  @ApiProperty({ type: [ParameterValueDto], description: 'Retrieved parameters with credible intervals.' })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ParameterValueDto)
  parameters!: ParameterValueDto[];
  @ApiProperty({ type: ProvenanceDto, description: 'Where the result came from.' })
  @ValidateNested()
  @Type(() => ProvenanceDto)
  provenance!: ProvenanceDto;
}

/** Answer of the internal endpoint that stores a result. */
export class StoredResultDto {
  @ApiProperty({
    format: 'uuid',
    description: 'ID of the stored result (the existing one if the job already had a result).',
  })
  id!: string;
}

export class ResultDto {
  @ApiProperty({ format: 'uuid', description: 'Result ID.' }) id!: string;
  @ApiProperty({ format: 'uuid', description: 'Job that produced the result.' }) jobId!: string;
  @ApiProperty({ format: 'uuid', description: 'Model version used.' }) modelVersionId!: string;
  @ApiProperty({ description: 'Reliability flag (K3): false = unusual input' }) isInDistribution!: boolean;
  @ApiProperty({
    description: 'Distance of the input from the training data; above `oodThreshold` the input is flagged as unusual.',
  })
  oodScore!: number;
  @ApiPropertyOptional({ description: 'Threshold that decided the flag; absent for results stored before 24.11.2026' })
  oodThreshold?: number;
  @ApiPropertyOptional({ description: 'Why the input was flagged, when the model gives a reason.' }) oodReason?: string;
  @ApiProperty({
    enum: ['private', 'shared', 'public'],
    description:
      'private = owner only; shared = also curators and administrators; public = also anyone with the public identifier.',
  })
  visibility!: string;
  @ApiPropertyOptional({ description: 'Identifier of the public result page; present on public results.' })
  publicIdentifier?: string;
  @ApiProperty({ description: 'When the result was stored (ISO 8601, UTC).' }) createdAt!: Date;
  @ApiPropertyOptional({ description: 'When the owner shared the result.' }) sharedAt?: Date;
  @ApiProperty({ type: [ParameterValueDto], description: 'Retrieved parameters with credible intervals.' })
  parameters!: ParameterValueDto[];
  @ApiProperty({
    type: ProvenanceDto,
    description: 'Where the result came from (W3C PROV-style: entity, activity, agent).',
  })
  provenance!: ProvenanceDto;
}

export class RegistrySearchDto {
  @ApiPropertyOptional({
    description: 'Start of a result ID, a public identifier or a spectrum checksum (SHA-256)',
    example: '0ef5',
  })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  q?: string;
  @ApiPropertyOptional({ description: 'Start of the target (planet) name, in any letter case', example: 'wasp' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  target?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Only results of this model version' })
  @IsOptional()
  @IsUUID()
  modelVersionId?: string;
  @ApiPropertyOptional({
    description: 'true: only results whose input is in distribution; false: only flagged (unusual) inputs',
  })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  inDistribution?: boolean;
  @ApiPropertyOptional({
    type: 'integer',
    description: 'Parameter whose median `min` and `max` filter (`GET /api/catalog/parameters`)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  parameterId?: number;
  @ApiPropertyOptional({ description: 'Lowest median of `parameterId` (inclusive)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  min?: number;
  @ApiPropertyOptional({ description: 'Highest median of `parameterId` (inclusive)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  max?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Results per page' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
  @ApiPropertyOptional({ type: 'integer', minimum: 0, default: 0, description: 'Results to skip' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset = 0;
}

export class ResultPageDto {
  @ApiProperty({ description: 'Number of matching results, of which `items` is one page.' }) total!: number;
  @ApiProperty({ type: [ResultDto], description: 'Results of this page.' }) items!: ResultDto[];
}

export class CreateExportDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    maxItems: 1000,
    description: 'IDs of shared or public results, 1 to 1,000.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  resultIds!: string[];
  @ApiProperty({
    enum: ['csv', 'json'],
    description: 'csv: one row per parameter value; json: full records with provenance.',
  })
  @IsIn(['csv', 'json'])
  format!: 'csv' | 'json';
}

export class RefusedItemDto {
  @ApiProperty({ format: 'uuid', description: 'Result that was not exported.' }) resultId!: string;
  @ApiProperty({ description: 'Why, in words.' }) reason!: string;
}

export class ExportDto {
  @ApiProperty({ format: 'uuid', description: 'Export ID (recorded for audit).' }) id!: string;
  @ApiProperty({ type: [String], description: 'IDs of the exported results.' }) included!: string[];
  @ApiProperty({ type: [RefusedItemDto], description: 'Results that may not be exported, with the reason (UC-2 A1)' })
  refused!: RefusedItemDto[];
  @ApiPropertyOptional({ example: 'text/csv', description: 'Media type of `content`: text/csv or application/json.' })
  mediaType?: string;
  @ApiPropertyOptional({ description: 'File content; absent when nothing could be exported' }) content?: string;
}

export class MyResultsQueryDto {
  @ApiPropertyOptional({
    description: 'true: only results whose input is in distribution; false: only flagged (unusual) inputs',
  })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  inDistribution?: boolean;
  @ApiPropertyOptional({
    enum: ['newest', 'oldest'],
    default: 'newest',
    description: 'Order by the time the result was stored',
  })
  @IsOptional()
  @IsIn(['newest', 'oldest'])
  order: 'newest' | 'oldest' = 'newest';
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Results per page' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
  @ApiPropertyOptional({ type: 'integer', minimum: 0, default: 0, description: 'Results to skip' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset = 0;
}

export class VisibilityDto {
  @ApiProperty({ enum: ['private', 'shared', 'public'], description: 'Visibility of the result.' }) visibility!: string;
}
