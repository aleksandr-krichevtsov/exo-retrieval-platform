import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiParam,
  ApiOperation,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, InternalOnly, Public, Roles, STAFF_ROLES } from '@exo/common';
import {
  CreateExportDto,
  CreateResultDto,
  StoredResultDto,
  ExportDto,
  MyResultsQueryDto,
  RegistrySearchDto,
  ResultDto,
  ResultPageDto,
  VisibilityDto,
} from './dto';
import { RegistryService } from './registry.service';

@ApiTags('registry')
@Controller()
export class RegistryController {
  constructor(private readonly service: RegistryService) {}

  @InternalOnly()
  @ApiSecurity('internal')
  @Post('internal/results')
  @ApiCreatedResponse({
    type: StoredResultDto,
    description: 'Result stored; a repeated call for the same job returns the same ID',
  })
  @ApiForbiddenResponse({ description: 'The internal token is missing or wrong ("Internal endpoint")' })
  @ApiOperation({
    operationId: 'storeResult',
    summary: 'Store the result of a job (internal)',
    description:
      'Called by the retrieval service when a job has succeeded. Needs the internal token; the gateway refuses this path from outside. Idempotent: one result per job, a repeated call returns the stored ID.',
  })
  create(@Body() dto: CreateResultDto): Promise<StoredResultDto> {
    return this.service.create(dto);
  }

  @InternalOnly()
  @ApiSecurity('internal')
  @Get('internal/results/by-job/:jobId/visibility')
  @ApiOkResponse({ type: VisibilityDto, description: 'Visibility of the result of the job' })
  @ApiNotFoundResponse({ description: 'No result for this job yet' })
  @ApiForbiddenResponse({ description: 'The internal token is missing or wrong ("Internal endpoint")' })
  @ApiParam({ name: 'jobId', format: 'uuid', description: 'Job ID' })
  @ApiOperation({
    operationId: 'getResultVisibilityOfJob',
    summary: 'Get the visibility of the result of a job (internal)',
    description:
      'Called by the retrieval service before it shows the input spectrum of a job to a curator or administrator. Needs the internal token; the gateway refuses this path from outside.',
  })
  visibilityOfJob(@Param('jobId', new ParseUUIDPipe()) jobId: string): Promise<VisibilityDto> {
    return this.service.visibilityOfJob(jobId);
  }

  @ApiBearerAuth()
  @Get('results')
  @ApiOkResponse({ type: ResultPageDto, description: 'Own results; filter by reliability; newest or oldest first' })
  @ApiOperation({
    operationId: 'listMyResults',
    summary: 'List my results',
    description:
      'Your results, one page at a time (`limit`, `offset`), newest or oldest first, optionally only flagged or only unflagged ones.',
  })
  mine(@CurrentUser() user: AuthUser, @Query() q: MyResultsQueryDto): Promise<ResultPageDto> {
    return this.service.mine(user, q);
  }

  @ApiBearerAuth()
  @Get('results/:id')
  @ApiOkResponse({ type: ResultDto })
  @ApiNotFoundResponse()
  @ApiOperation({
    operationId: 'getResult',
    summary: 'Get a result',
    description:
      'One result with parameters, reliability flag and provenance. The owner can read it; curators and administrators only when it is shared or public.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Result ID' })
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ResultDto> {
    return this.service.get(user, id);
  }

  @ApiBearerAuth()
  @Post('results/:id/share')
  @HttpCode(200)
  @ApiOkResponse({ type: ResultDto, description: 'The result is shared; it can no longer be changed or deleted' })
  @ApiOperation({
    operationId: 'shareResult',
    summary: 'Share a result with the registry',
    description:
      'Makes one of your results visible to curators. This cannot be undone: from then on the database refuses any change or deletion of the result, and a curator can export it, which makes it public. Sharing a shared result again changes nothing.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Result ID' })
  share(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ResultDto> {
    return this.service.share(user, id);
  }

  @Public()
  @Get('public/results/:publicIdentifier')
  @ApiOkResponse({ type: ResultDto, description: 'Public result page, readable without an account (US-6.3)' })
  @ApiOperation({
    operationId: 'getPublicResult',
    summary: 'Get a public result',
    description:
      'A public result by its public identifier, readable without an account. The user ID of the owner is left out.',
  })
  @ApiParam({
    name: 'publicIdentifier',
    description: 'Public identifier of the result, from its public link',
    example: 'exo.test.result-0001',
  })
  getPublic(@Param('publicIdentifier') pid: string): Promise<ResultDto> {
    return this.service.getPublic(pid);
  }

  @ApiBearerAuth()
  @Roles(...STAFF_ROLES)
  @Get('registry/results')
  @ApiOkResponse({ type: ResultPageDto, description: 'Search over shared and public results' })
  @ApiOperation({
    operationId: 'searchRegistry',
    summary: 'Search the registry',
    description:
      'Shared and public results, one page at a time. Search by the start of a result ID, a public identifier or a spectrum checksum; filter by the start of the target name, model version, reliability flag and the range of one parameter.',
  })
  search(@Query() q: RegistrySearchDto): Promise<ResultPageDto> {
    return this.service.search(q);
  }

  @ApiBearerAuth()
  @Roles(...STAFF_ROLES)
  @Post('exports')
  @ApiCreatedResponse({ type: ExportDto })
  @ApiServiceUnavailableResponse({
    description: 'The catalog could not be reached, so the terms could not be checked; nothing was exported',
  })
  @ApiNotFoundResponse({
    description: 'Some of the selected results do not exist or are not shared; nothing was exported',
  })
  @ApiOperation({
    operationId: 'createExport',
    summary: 'Export results',
    description:
      'Exports shared or public results as CSV or JSON. The terms of the training data are checked for every result: results whose terms do not allow export are listed in `refused` with the reason, the others are in the file (`content`). Every result in the file becomes public, with the identifier `exo.<result ID>`: anyone can read its page without signing in, and this cannot be undone. If any selected result does not exist or is private, nothing is exported (404, same answer for both cases).',
  })
  export(@CurrentUser() user: AuthUser, @Body() dto: CreateExportDto): Promise<ExportDto> {
    return this.service.export(user, dto);
  }
}
