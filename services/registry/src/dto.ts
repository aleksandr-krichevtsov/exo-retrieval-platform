import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

export class ParameterValueDto {
  @ApiProperty() @IsInt() parameterId!: number;
  @ApiProperty() @IsNumber() median!: number;
  @ApiProperty() @IsNumber() ci68Low!: number;
  @ApiProperty() @IsNumber() ci68High!: number;
  @ApiProperty() @IsNumber() ci95Low!: number;
  @ApiProperty() @IsNumber() ci95High!: number;
}

export class ProvenanceDto {
  @ApiProperty() @Matches(/^[0-9a-f]{64}$/) spectrumSha256!: string;
  @ApiProperty() @Matches(/^[0-9a-f]{64}$/) modelArtifactSha256!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() datasetVersionId!: string;
  @ApiProperty() @IsString() @Length(1, 60) softwareVersion!: string;
  @ApiProperty() @IsDateString() activityStartedAt!: string;
  @ApiProperty() @IsDateString() activityEndedAt!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() agentUserId!: string;
  @ApiProperty() @IsString() @Length(1, 60) agentService!: string;
}

/** Sent by the retrieval service when a job has finished (internal endpoint). */
export class CreateResultDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() jobId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() ownerUserId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() modelVersionId!: string;
  @ApiProperty() @IsBoolean() isInDistribution!: boolean;
  @ApiProperty() @IsNumber() @Min(0) oodScore!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 300) oodReason?: string;
  @ApiProperty({ type: [ParameterValueDto] }) @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ParameterValueDto) parameters!: ParameterValueDto[];
  @ApiProperty({ type: ProvenanceDto }) @ValidateNested() @Type(() => ProvenanceDto) provenance!: ProvenanceDto;
}

export class ResultDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) jobId!: string;
  @ApiProperty({ format: 'uuid' }) modelVersionId!: string;
  @ApiProperty({ description: 'Reliability flag (K3): false = unusual input' }) isInDistribution!: boolean;
  @ApiProperty() oodScore!: number;
  @ApiPropertyOptional() oodReason?: string;
  @ApiProperty({ enum: ['private', 'shared', 'public'] }) visibility!: string;
  @ApiPropertyOptional() publicIdentifier?: string;
  @ApiProperty() createdAt!: Date;
  @ApiPropertyOptional() sharedAt?: Date;
  @ApiProperty({ type: [ParameterValueDto] }) parameters!: ParameterValueDto[];
  @ApiProperty({ type: ProvenanceDto }) provenance!: ProvenanceDto;
}

export class RegistrySearchDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() modelVersionId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() inDistribution?: boolean;
  @ApiPropertyOptional({ description: 'Filter by the median of this parameter' }) @IsOptional() @Type(() => Number) @IsInt() parameterId?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() min?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() max?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset = 0;
}

export class ResultPageDto {
  @ApiProperty() total!: number;
  @ApiProperty({ type: [ResultDto] }) items!: ResultDto[];
}

export class CreateExportDto {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 1000 }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID('all', { each: true }) resultIds!: string[];
  @ApiProperty({ enum: ['csv', 'json'] }) @IsIn(['csv', 'json']) format!: 'csv' | 'json';
}

export class RefusedItemDto {
  @ApiProperty({ format: 'uuid' }) resultId!: string;
  @ApiProperty() reason!: string;
}

export class ExportDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: [String] }) included!: string[];
  @ApiProperty({ type: [RefusedItemDto], description: 'Results that may not be exported, with the reason (UC-2 A1)' }) refused!: RefusedItemDto[];
  @ApiPropertyOptional({ example: 'text/csv' }) mediaType?: string;
  @ApiPropertyOptional({ description: 'File content; absent when nothing could be exported' }) content?: string;
}
