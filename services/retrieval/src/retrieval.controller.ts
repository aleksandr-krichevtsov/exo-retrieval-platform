import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiTags, ApiUnprocessableEntityResponse } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Roles } from '@exo/common';
import { BatchDto, CreateBatchDto, CreateJobDto, JobDto, SpectrumDto } from './dto';
import { RetrievalService } from './retrieval.service';
import { MAX_FILE_BYTES } from './spectrum-csv';

@ApiTags('retrieval')
@ApiBearerAuth()
@Roles('researcher', 'admin')
@Controller()
export class RetrievalController {
  constructor(private readonly service: RetrievalService) {}

  @Post('spectra')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES + 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiCreatedResponse({ type: SpectrumDto })
  @ApiUnprocessableEntityResponse({ description: 'The file does not match the expected format; the message says what to fix' })
  upload(@CurrentUser() user: AuthUser, @UploadedFile() file?: Express.Multer.File): Promise<SpectrumDto> {
    return this.service.upload(user, file);
  }

  @Get('spectra')
  @ApiOkResponse({ type: [SpectrumDto] })
  spectra(@CurrentUser() user: AuthUser): Promise<SpectrumDto[]> {
    return this.service.mySpectra(user);
  }

  @Post('jobs')
  @ApiCreatedResponse({ type: JobDto, description: 'Job queued; poll GET /jobs/{id} until it succeeds or fails' })
  createJob(@CurrentUser() user: AuthUser, @Body() dto: CreateJobDto): Promise<JobDto> {
    return this.service.createJob(user, dto);
  }

  @Get('jobs/:id')
  @ApiOkResponse({ type: JobDto })
  job(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<JobDto> {
    return this.service.job(user, id);
  }

  @Post('batches')
  @ApiCreatedResponse({ type: BatchDto })
  createBatch(@CurrentUser() user: AuthUser, @Body() dto: CreateBatchDto): Promise<BatchDto> {
    return this.service.createBatch(user, dto);
  }

  @Get('batches/:id')
  @ApiOkResponse({ type: BatchDto })
  batch(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<BatchDto> {
    return this.service.batch(user, id);
  }
}
