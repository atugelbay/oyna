import {
  Controller,
  Get,
  Patch,
  Param,
  Query,
  Body,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';
import { LoyaltyStatus, Role } from '@prisma/client';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { VisitRulesDto, type VisitStatus } from './visit-status';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards';
import { Roles, CurrentUser } from '../common/decorators';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Профиль текущего пользователя' })
  getMe(@CurrentUser('id') userId: string) {
    return this.usersService.findById(userId);
  }

  @Get('stats')
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  @ApiOperation({ summary: 'Статистика игроков (newToday, birthdaysToday)' })
  @ApiQuery({ name: 'venueId', required: false })
  getStats(@Query('venueId') venueId?: string) {
    return this.usersService.getStats(venueId);
  }

  @Get('visit-rules')
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  @ApiOperation({ summary: 'Пороги статусов игрока (Новый / Постоянный / Нечастый / Неактивный)' })
  getVisitRules() {
    return this.usersService.getVisitRules();
  }

  @Patch('visit-rules')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Изменить пороги статусов игрока (только владелец)' })
  setVisitRules(@Body() dto: VisitRulesDto) {
    return this.usersService.setVisitRules(dto);
  }

  @Get('search')
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  @ApiOperation({ summary: 'Поиск пользователей по телефону/имени/нику' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({
    name: 'filter',
    required: false,
    description: 'newToday | birthdayToday',
  })
  search(
    @CurrentUser('role') role: Role,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('filter') filter?: string,
    @Query('segment') segment?: LoyaltyStatus,
    @Query('status') status?: VisitStatus,
    @Query('balances') balances?: string,
  ) {
    const allowed = filter === 'newToday' || filter === 'birthdayToday' ? filter : undefined;
    return this.usersService.search(
      q || '',
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 20,
      allowed,
      role === Role.ADMIN,
      { segment: segment && Object.values(LoyaltyStatus).includes(segment) ? segment : undefined, status, balances: balances === 'true' },
    );
  }

  @Get(':id')
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  @ApiOperation({ summary: 'Профиль пользователя по ID' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') role: Role,
  ) {
    return this.usersService.findById(id, role === Role.ADMIN || actorId === id);
  }

  @Patch(':id')
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  @ApiOperation({ summary: 'Редактирование пользователя (CRM)' })
  @ApiResponse({ status: 200, description: 'Обновлено' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser('id') actorId: string,
    @CurrentUser('role') actorRole: Role,
  ) {
    return this.usersService.update(id, dto, { id: actorId, role: actorRole });
  }
}


