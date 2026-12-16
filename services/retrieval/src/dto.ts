import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, IsUUID, Length, Matches } from 'class-validator';

export class SpectrumDto {
  @ApiProperty({ format: 'uuid', description: 'Spectrum ID; send it as `spectrumId` when creating a job.' })
  id!: string;
  @ApiProperty({ example: 'planet_a.csv', description: 'Name of the uploaded file.' }) fileName!: string;
  @ApiProperty({ description: 'SHA-256 of the uploaded file; the same file cannot be uploaded twice by one user.' })
  checksumSha256!: string;
  @ApiProperty({ example: 'demo-8', description: 'Code of the wavelength grid the spectrum was checked against.' })
  grid!: string;
  @ApiProperty({ example: 8, description: 'Number of wavelength bins in the spectrum.' }) bins!: number;
  @ApiProperty({ description: 'When the file was uploaded (ISO 8601, UTC).' }) uploadedAt!: Date;
}

export class CreateJobDto {
  @ApiProperty({
    format: 'uuid',
    description: 'ID of one of your spectra (from `POST /api/retrieval/spectra` or `GET /api/retrieval/spectra`).',
  })
  @IsUUID()
  spectrumId!: string;
  @ApiProperty({ format: 'uuid', description: 'A model version that passed its calibration report' })
  @IsUUID()
  modelVersionId!: string;
}

export class CreateBatchDto {
  @ApiProperty({ example: 'Survey 2026-11', description: 'Name of the batch, shown in the batch list.' })
  @IsString()
  @Length(1, 120)
  @Matches(/\S/, { message: 'Enter a label for the batch' })
  label!: string;
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 1000, description: 'IDs of your spectra, 1 to 1,000.' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  spectrumIds!: string[];
  @ApiProperty({
    format: 'uuid',
    description: 'A model version that passed its calibration report (`GET /api/catalog/model-versions?usable=true`).',
  })
  @IsUUID()
  modelVersionId!: string;
}

export class JobDto {
  @ApiProperty({ format: 'uuid', description: 'Job ID.' }) id!: string;
  @ApiProperty({ format: 'uuid', description: 'Spectrum the job runs on.' }) spectrumId!: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Batch the job belongs to; absent for a single retrieval.' })
  batchId?: string;
  @ApiProperty({ format: 'uuid', description: 'Model version used.' }) modelVersionId!: string;
  @ApiProperty({
    enum: ['queued', 'running', 'succeeded', 'failed'],
    description: 'queued → running → succeeded or failed.',
  })
  status!: string;
  @ApiProperty({ description: 'When the job was created (ISO 8601, UTC).' }) submittedAt!: Date;
  @ApiPropertyOptional({ description: 'When the run started.' }) startedAt?: Date;
  @ApiPropertyOptional({ description: 'When the run ended.' }) finishedAt?: Date;
  @ApiPropertyOptional({ description: 'Why the job failed' }) error?: string;
}

export class BatchDto {
  @ApiProperty({ format: 'uuid', description: 'Batch ID.' }) id!: string;
  @ApiProperty({ description: 'Name of the batch.' }) label!: string;
  @ApiProperty({ description: 'When the batch was created (ISO 8601, UTC).' }) submittedAt!: Date;
  @ApiProperty({ description: 'Number of jobs in the batch.' }) jobsTotal!: number;
  @ApiProperty({ description: 'Jobs that produced a result.' }) jobsSucceeded!: number;
  @ApiProperty({ description: 'Jobs that failed; their `error` says why.' }) jobsFailed!: number;
  @ApiProperty({ description: 'Jobs still queued or running.' }) jobsOpen!: number;
}

export class GridBinDto {
  @ApiProperty({ example: 0, description: 'Position of the bin in the grid, counted from 0.' }) binIndex!: number;
  @ApiProperty({ example: 1.0, description: 'Bin centre, micrometres.' }) wavelengthUm!: number;
}

export class GridDto {
  @ApiProperty({ example: 'demo-8', description: 'Code of the active wavelength grid.' }) code!: string;
  @ApiProperty({ type: [GridBinDto], description: 'Bin centres the uploaded file must match, within 0.001 µm' })
  bins!: GridBinDto[];
  @ApiProperty({ example: 104857600, description: 'Largest accepted file, bytes' }) maxFileBytes!: number;
}

export class SpectrumPointDto {
  @ApiProperty({ example: 1.0, description: 'Bin centre, micrometres.' }) wavelengthUm!: number;
  @ApiProperty({ example: 0.0145, description: 'Transit depth (fraction, not per cent).' }) depth!: number;
  @ApiProperty({ example: 0.00004, description: '1σ uncertainty of the transit depth.' }) depthErr!: number;
}

export class SpectrumDetailDto extends SpectrumDto {
  @ApiProperty({ type: [SpectrumPointDto], description: 'Points of the spectrum, by wavelength' })
  points!: SpectrumPointDto[];
}
