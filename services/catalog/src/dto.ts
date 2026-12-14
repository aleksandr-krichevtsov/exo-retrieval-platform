import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class LicenceDto {
  @ApiProperty({ example: 'CC-BY-4.0', description: 'SPDX-style licence code.' }) code!: string;
  @ApiProperty({ description: 'Full name of the licence.' }) name!: string;
  @ApiProperty({ description: 'Link to the licence text.' }) url!: string;
  @ApiProperty({ description: 'Whether the licence allows commercial use.' }) commercialUseAllowed!: boolean;
}

export class DatasetDto {
  @ApiProperty({ format: 'uuid', description: 'Dataset ID.' }) id!: string;
  @ApiProperty({ example: 'abc', description: 'Short code of the dataset.' }) code!: string;
  @ApiProperty({ description: 'Name of the dataset.' }) name!: string;
  @ApiProperty({ description: 'Where the dataset is published.' }) sourceUrl!: string;
  @ApiProperty({ type: LicenceDto, description: 'Licence of the dataset.' }) licence!: LicenceDto;
  @ApiProperty({ description: 'Whether the data themselves may be redistributed.' }) redistributionAllowed!: boolean;
  @ApiProperty({ description: 'Whether results derived from this dataset may be exported (US-1.3)' })
  derivedExportAllowed!: boolean;
  @ApiPropertyOptional({ description: 'Extra terms of use, in words.' }) termsNote?: string;
}

export class ParameterDto {
  @ApiProperty({ description: 'Parameter ID; referenced by `parameterId` in results.' }) id!: number;
  @ApiProperty({ example: 'temperature', description: 'Short code of the parameter.' }) code!: string;
  @ApiProperty({ description: 'Name of the parameter for people.' }) name!: string;
  @ApiProperty({ example: 'K', description: 'Unit of the values (for abundances: log10 of the mixing ratio).' })
  unit!: string;
}

export class ModelVersionDto {
  @ApiProperty({ format: 'uuid', description: 'Model version ID; send it as `modelVersionId` when creating a job.' })
  id!: string;
  @ApiProperty({ example: 'surrogate', description: 'Name of the model.' }) model!: string;
  @ApiProperty({ example: 2, description: '1 = signal extraction, 2 = atmospheric retrieval' }) stage!: number;
  @ApiProperty({ example: '0.1.0', description: 'Version of the model (semantic versioning).' }) version!: string;
  @ApiProperty({
    enum: ['candidate', 'active', 'retired'],
    description: 'candidate = not yet released; active = may be used; retired = kept for old results only.',
  })
  status!: string;
  @ApiProperty({ description: 'Passed its calibration report; only such versions may be used (UC-1 precondition)' })
  calibrationPassed!: boolean;
  @ApiProperty({ description: 'SHA-256 of the model file' }) artifactSha256!: string;
  @ApiProperty({ type: DatasetDto, description: 'Training data; its terms decide whether results may be exported' })
  trainedOn!: DatasetDto;
  @ApiProperty({ format: 'uuid', description: 'ID of the training dataset version.' })
  trainedOnDatasetVersionId!: string;
  @ApiProperty({ example: 'test-1', description: 'Label of the training dataset version' })
  trainedOnDatasetVersionLabel!: string;
  @ApiProperty({ type: [ParameterDto], description: 'Parameters the model retrieves.' }) parameters!: ParameterDto[];
}

export class ModelVersionQuery {
  @ApiPropertyOptional({
    description:
      'true: only versions that may be used for a retrieval: active, calibration report passed, atmospheric retrieval model (stage 2)',
  })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  usable?: boolean;
}
