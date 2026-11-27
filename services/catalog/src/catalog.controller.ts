import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiParam, ApiOperation, ApiBearerAuth, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '@exo/common';
import { CatalogRepository } from './catalog.repository';
import { DatasetDto, ModelVersionDto, ModelVersionQuery, ParameterDto } from './dto';

@ApiTags('catalog')
@ApiBearerAuth()
@Controller()
export class CatalogController {
  constructor(private readonly repo: CatalogRepository) {}

  @Get('datasets')
  @ApiOkResponse({ type: [DatasetDto] })
  @ApiOperation({ operationId: 'listDatasets', summary: 'List datasets', description: 'Datasets the models are trained on, with their licences and the terms that decide whether derived results may be exported.' })
  datasets(): Promise<DatasetDto[]> {
    return this.repo.datasets();
  }

  /** Public: the public result page needs the parameter names; the list contains no personal data. */
  @Public()
  @Get('parameters')
  @ApiOkResponse({ type: [ParameterDto] })
  @ApiOperation({ operationId: 'listParameters', summary: 'List atmospheric parameters', description: 'Parameters a model can retrieve, with units. Public: the public result page needs the names.' })
  parameters(): Promise<ParameterDto[]> {
    return this.repo.parameters();
  }

  @Get('model-versions')
  @ApiOkResponse({ type: [ModelVersionDto] })
  @ApiOperation({ operationId: 'listModelVersions', summary: 'List model versions', description: 'All model versions, or with `usable=true` only those that may be used for a retrieval: active, calibration report passed, atmospheric retrieval model (stage 2).' })
  modelVersions(@Query() q: ModelVersionQuery): Promise<ModelVersionDto[]> {
    return this.repo.modelVersions({ usable: q.usable });
  }

  /** Public: a public result page shows the model and its training data (method transparency, BA BG1). */
  @Public()
  @Get('model-versions/:id')
  @ApiOkResponse({ type: ModelVersionDto })
  @ApiNotFoundResponse({ description: 'No model version with this ID' })
  @ApiOperation({ operationId: 'getModelVersion', summary: 'Get a model version', description: 'One model version with its training data and parameters. Public: a public result page shows the method behind the values.' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Model version ID' })
  async modelVersion(@Param('id', new ParseUUIDPipe()) id: string): Promise<ModelVersionDto> {
    const [mv] = await this.repo.modelVersions({ id });
    if (!mv) throw new NotFoundException('No model version with this ID');
    return mv;
  }
}
