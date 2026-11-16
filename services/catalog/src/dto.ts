import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class LicenceDto {
  @ApiProperty({ example: 'CC-BY-4.0' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() url!: string;
  @ApiProperty() commercialUseAllowed!: boolean;
}

export class DatasetDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'abc' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() sourceUrl!: string;
  @ApiProperty({ type: LicenceDto }) licence!: LicenceDto;
  @ApiProperty() redistributionAllowed!: boolean;
  @ApiProperty({ description: 'Whether results derived from this dataset may be exported (US-1.3)' }) derivedExportAllowed!: boolean;
  @ApiPropertyOptional() termsNote?: string;
}

export class ParameterDto {
  @ApiProperty() id!: number;
  @ApiProperty({ example: 'temperature' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: 'K' }) unit!: string;
}

export class ModelVersionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'surrogate' }) model!: string;
  @ApiProperty({ example: 2, description: '1 = signal extraction, 2 = atmospheric retrieval' }) stage!: number;
  @ApiProperty({ example: '0.1.0' }) version!: string;
  @ApiProperty({ enum: ['candidate', 'active', 'retired'] }) status!: string;
  @ApiProperty({ description: 'Passed its calibration report; only such versions may be used (UC-1 precondition)' }) calibrationPassed!: boolean;
  @ApiProperty({ description: 'SHA-256 of the model file' }) artifactSha256!: string;
  @ApiProperty({ type: DatasetDto, description: 'Training data; its terms decide whether results may be exported' }) trainedOn!: DatasetDto;
  @ApiProperty({ format: 'uuid' }) trainedOnDatasetVersionId!: string;
  @ApiProperty({ type: [ParameterDto] }) parameters!: ParameterDto[];
}

export class ModelVersionQuery {
  @ApiPropertyOptional({ description: 'true: only versions that may be used for retrieval' })
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean()
  usable?: boolean;
}
