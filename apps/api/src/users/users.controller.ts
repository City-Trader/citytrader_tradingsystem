import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedPrincipal, CurrentUser } from '../auth/decorators/auth.decorators';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get current authenticated user profile and entitlements' })
  public async getMe(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.usersService.getProfileOrThrow(user.userId);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update safe profile fields (roles/verification cannot be modified)' })
  public async updateMe(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: UpdateProfileDto,
    @Req() req: RequestWithId,
  ) {
    return this.usersService.updateProfile(user.userId, dto, {
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      roles: user.roles,
    });
  }

  @Get('me/sessions')
  @ApiOperation({ summary: 'List active sessions for the current user' })
  public async listMySessions(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.usersService.listMySessions(user.userId, user.sessionId);
  }

  @Delete('me/sessions/:id')
  @ApiOperation({ summary: 'Revoke one of the current user active sessions' })
  public async revokeMySession(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) sessionId: string,
    @Req() req: RequestWithId,
  ) {
    return this.usersService.revokeMySession(user.userId, sessionId, {
      requestId: req.requestId ?? 'unknown',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      roles: user.roles,
    });
  }
}
