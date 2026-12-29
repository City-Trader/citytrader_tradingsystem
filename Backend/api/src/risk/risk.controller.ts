import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { AverageEntryRequestDto, RiskEstimateDto } from './dto/risk.dto';
import { RiskService } from './risk.service';

@ApiTags('Risk Calculator')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('risk')
export class RiskController {
  constructor(private readonly risk: RiskService) {}

  @Post('estimate')
  @HttpCode(HttpStatus.OK)
  @Permissions('risk:estimate')
  @ApiOperation({ summary: 'Broker-aware USD/USC risk & downward-normalized lot estimate (analytics only)' })
  public async estimate(@Body() dto: RiskEstimateDto) {
    return this.risk.estimate(dto);
  }

  @Post('average-entry')
  @HttpCode(HttpStatus.OK)
  @Permissions('risk:estimate')
  @ApiOperation({ summary: 'Weighted average entry price separated by symbol, direction, and contractSize' })
  public averageEntry(@Body() dto: AverageEntryRequestDto) {
    return this.risk.averageEntry(dto);
  }

  @Get('symbol-specs/:symbol')
  @Permissions('risk:estimate')
  @ApiOperation({ summary: 'Retrieve broker symbol risk specifications (clearly marked when mock)' })
  public async getSpec(@Param('symbol') symbol: string) {
    return this.risk.getSymbolRiskSpec(symbol);
  }
}
