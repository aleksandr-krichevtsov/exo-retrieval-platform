import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiParam,
  ApiOperation,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Roles, ROLE, STAFF_ROLES } from '@exo/common';
import {
  BatchDto,
  CreateBatchDto,
  CreateJobDto,
  GridDto,
  JobDto,
  SpectrumDetailDto,
  SpectrumDto,
  UploadSpectrumDto,
} from './dto';
import { RetrievalService } from './retrieval.service';
import { MAX_FILE_BYTES } from './spectrum-csv';

@ApiTags('retrieval')
@ApiBearerAuth()
// BA US-5.4 and UX spec, Section 4: only researchers upload and run retrievals. The roles are set on each
// endpoint (not on the class), so that they also appear in the OpenAPI description of each operation.
@Controller()
export class RetrievalController {
  constructor(private readonly service: RetrievalService) {}

  @Post('spectra')
  // Files up to 110 MB are received, so that a file just over 100 MB gets the clear 422 message of the service; larger
  // files are cut off while they arrive (413). nginx of the web container has the same 110 MB limit.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES + 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        source: { type: 'string', maxLength: 200, description: 'Where the spectrum comes from.' },
        reductionPipeline: { type: 'string', maxLength: 200, description: 'How the spectrum was produced.' },
        targetName: { type: 'string', maxLength: 100, description: 'Planet or object name (optional).' },
      },
      required: ['file', 'source', 'reductionPipeline'],
    },
  })
  @ApiCreatedResponse({ type: SpectrumDto })
  @ApiUnprocessableEntityResponse({
    description: 'The file does not match the expected format; the message says what to fix',
  })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'uploadSpectrum',
    summary: 'Upload a spectrum',
    description:
      'Uploads one transit spectrum as a CSV file (`multipart/form-data`, field `file`) with its `source`, `reductionPipeline` and, optionally, `targetName`; these go into the provenance record of every result of the spectrum. The file is checked against the active wavelength grid (`GET /api/retrieval/grid`) before anything is stored; a file that does not match is refused with 422 and a message that says what to fix. The same file cannot be uploaded twice by one user (409).',
  })
  upload(
    @CurrentUser() user: AuthUser,
    @Body() meta: UploadSpectrumDto,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<SpectrumDto> {
    return this.service.upload(user, file, meta);
  }

  @Get('grid')
  @ApiOkResponse({ type: GridDto, description: 'Wavelength grid an uploaded file must match' })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'getGrid',
    summary: 'Get the wavelength grid',
    description: 'The wavelength bins an uploaded spectrum must match, and the largest accepted file size.',
  })
  grid(): Promise<GridDto> {
    return this.service.grid();
  }

  @Get('spectra')
  @ApiOkResponse({ type: [SpectrumDto] })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'listSpectra',
    summary: 'List my spectra',
    description: 'Your uploaded spectra, newest first (at most 200).',
  })
  spectra(@CurrentUser() user: AuthUser): Promise<SpectrumDto[]> {
    return this.service.mySpectra(user);
  }

  @Post('jobs')
  @ApiCreatedResponse({
    type: JobDto,
    description:
      'Job queued; poll GET /jobs/{id} until it succeeds or fails. Idempotent: a spectrum and model version that already have a job return that job; a failed job is queued again.',
  })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'createJob',
    summary: 'Start a retrieval',
    description:
      'Queues a retrieval of one of your spectra with a usable model version. Poll `GET /api/retrieval/jobs/{id}` until the status is `succeeded` or `failed`. Idempotent: if the spectrum already has a job with this model version, that job is returned; a failed job is queued again.',
  })
  createJob(@CurrentUser() user: AuthUser, @Body() dto: CreateJobDto): Promise<JobDto> {
    return this.service.createJob(user, dto);
  }

  @Get('jobs/:id')
  @ApiOkResponse({ type: JobDto })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'getJob',
    summary: 'Get a job',
    description: 'Status of one of your jobs. When it has succeeded, its result is in `GET /api/registry/results`.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Job ID' })
  job(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<JobDto> {
    return this.service.job(user, id);
  }

  @Get('jobs/:id/spectrum')
  @Roles(ROLE.researcher, ...STAFF_ROLES)
  @ApiOkResponse({
    type: SpectrumDetailDto,
    description: 'Input spectrum of the job; curators and admins only for shared results',
  })
  @ApiOperation({
    operationId: 'getJobSpectrum',
    summary: 'Get the input spectrum of a job',
    description:
      'The points of the spectrum the job ran on. The owner can always read it; curators and administrators only when the result is shared or public.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Job ID' })
  spectrumOfJob(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SpectrumDetailDto> {
    return this.service.spectrumOfJob(user, id);
  }

  @Get('batches')
  @ApiOkResponse({ type: [BatchDto], description: 'Own batches, newest first' })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'listBatches',
    summary: 'List my batches',
    description: 'Your batches with their progress, newest first (at most 100).',
  })
  batches(@CurrentUser() user: AuthUser): Promise<BatchDto[]> {
    return this.service.myBatches(user);
  }

  @Post('batches')
  @ApiCreatedResponse({
    type: BatchDto,
    description:
      'Batch queued. Spectra that already have a job with this model version are left out of the batch (not run again and not counted).',
  })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'createBatch',
    summary: 'Start a batch',
    description:
      'Queues retrievals of 1 to 1,000 of your spectra with one model version. Spectra that already have a job with this model version are left out of the batch, whatever the state of that job: they are not run again and not counted. Start a failed one again with `POST /api/retrieval/jobs`.',
  })
  createBatch(@CurrentUser() user: AuthUser, @Body() dto: CreateBatchDto): Promise<BatchDto> {
    return this.service.createBatch(user, dto);
  }

  @Get('batches/:id')
  @ApiOkResponse({ type: BatchDto })
  @Roles(ROLE.researcher)
  @ApiOperation({
    operationId: 'getBatch',
    summary: 'Get a batch',
    description: 'Progress of one of your batches: jobs total, succeeded, failed and still open.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Batch ID' })
  batch(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<BatchDto> {
    return this.service.batch(user, id);
  }
}
