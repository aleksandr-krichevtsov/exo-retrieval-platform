import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CatalogRepository } from './catalog.repository';
import { DatasetDto, ModelVersionDto, ModelVersionQuery, ParameterDto } from './dto';

@ApiTags('catalog')
@ApiBearerAuth()
@Controller()
export class CatalogController {
  constructor(private readonly repo: CatalogRepository) {}

  @Get('datasets')
  @ApiOkResponse({ type: [DatasetDto] })
  datasets(): Promise<DatasetDto[]> {
    return this.repo.datasets();
  }

  @Get('parameters')
  @ApiOkResponse({ type: [ParameterDto] })
  parameters(): Promise<ParameterDto[]> {
    return this.repo.parameters();
  }

  @Get('model-versions')
  @ApiOkResponse({ type: [ModelVersionDto] })
  modelVersions(@Query() q: ModelVersionQuery): Promise<ModelVersionDto[]> {
    return this.repo.modelVersions({ usable: q.usable });
  }

  @Get('model-versions/:id')
  @ApiOkResponse({ type: ModelVersionDto })
  @ApiNotFoundResponse({ description: 'No model version with this ID' })
  async modelVersion(@Param('id', new ParseUUIDPipe()) id: string): Promise<ModelVersionDto> {
    const [mv] = await this.repo.modelVersions({ id });
    if (!mv) throw new NotFoundException('No model version with this ID');
    return mv;
  }
}
