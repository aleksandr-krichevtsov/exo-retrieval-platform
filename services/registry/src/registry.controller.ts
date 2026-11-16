import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiSecurity, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser, InternalOnly, Public, Roles } from '@exo/common';
import { CreateExportDto, CreateResultDto, ExportDto, RegistrySearchDto, ResultDto, ResultPageDto } from './dto';
import { RegistryService } from './registry.service';

@ApiTags('registry')
@Controller()
export class RegistryController {
  constructor(private readonly service: RegistryService) {}

  @InternalOnly()
  @ApiSecurity('internal')
  @Post('internal/results')
  @ApiCreatedResponse({ description: 'Result stored; a repeated call for the same job returns the same ID' })
  create(@Body() dto: CreateResultDto): Promise<{ id: string }> {
    return this.service.create(dto);
  }

  @ApiBearerAuth()
  @Get('results')
  @ApiOkResponse({ type: ResultPageDto, description: 'Own results, newest first' })
  mine(@CurrentUser() user: AuthUser, @Query('limit') limit = '20', @Query('offset') offset = '0'): Promise<ResultPageDto> {
    return this.service.mine(user, Math.min(100, Math.max(1, Number(limit) || 20)), Math.max(0, Number(offset) || 0));
  }

  @ApiBearerAuth()
  @Get('results/:id')
  @ApiOkResponse({ type: ResultDto })
  @ApiNotFoundResponse()
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ResultDto> {
    return this.service.get(user, id);
  }

  @ApiBearerAuth()
  @Post('results/:id/share')
  @HttpCode(200)
  @ApiOkResponse({ type: ResultDto, description: 'The result is shared; it can no longer be changed or deleted' })
  share(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ResultDto> {
    return this.service.share(user, id);
  }

  @Public()
  @Get('public/results/:publicIdentifier')
  @ApiOkResponse({ type: ResultDto, description: 'Public result page, readable without an account (US-6.3)' })
  getPublic(@Param('publicIdentifier') pid: string): Promise<ResultDto> {
    return this.service.getPublic(pid);
  }

  @ApiBearerAuth()
  @Roles('curator', 'admin')
  @Get('registry/results')
  @ApiOkResponse({ type: ResultPageDto, description: 'Search over shared and public results' })
  search(@Query() q: RegistrySearchDto): Promise<ResultPageDto> {
    return this.service.search(q);
  }

  @ApiBearerAuth()
  @Roles('curator', 'admin')
  @Post('exports')
  @ApiCreatedResponse({ type: ExportDto })
  @ApiServiceUnavailableResponse({ description: 'The catalog could not be reached, so the terms could not be checked; nothing was exported' })
  export(@CurrentUser() user: AuthUser, @Body() dto: CreateExportDto): Promise<ExportDto> {
    return this.service.export(user, dto);
  }
}
