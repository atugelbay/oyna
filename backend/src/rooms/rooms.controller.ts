import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { LobbyQrService } from '../station/lobby-qr.service';
import { RoomsService } from './rooms.service';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { SetStationApiKeyDto } from './dto/set-station-api-key.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards';
import { Roles } from '../common/decorators';

@ApiTags('Rooms')
@Controller('rooms')
export class RoomsController {
  constructor(private roomsService: RoomsService, private lobbyQr: LobbyQrService) {}

  @Get('venue/:venueId')
  @ApiOperation({ summary: 'Комнаты по точке' })
  findByVenue(@Param('venueId', ParseUUIDPipe) venueId: string) {
    return this.roomsService.findByVenue(venueId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Детали комнаты' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.roomsService.findOne(id);
  }

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Создать комнату' })
  create(@Body() dto: CreateRoomDto) {
    return this.roomsService.create(dto);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Обновить комнату' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoomDto,
  ) {
    return this.roomsService.update(id, dto);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Удалить комнату' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.roomsService.remove(id);
  }

  @Post(':id/lobby-qr/refresh')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  async refreshQr(@Param('id', ParseUUIDPipe) id: string) {
    await this.roomsService.findOne(id);
    const result = await this.lobbyQr.pushLobbyQr(id, 'crm_settings');
    if (!result.startsWith('qr_enqueued:')) throw new BadRequestException('Адрес приложения игроков для QR не настроен');
    return { url: result.slice('qr_enqueued:'.length) };
  }

  @Post(':id/station-api-key')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Задать API-ключ Room Agent для комнаты (bcrypt, показывается только при вводе)',
  })
  setStationApiKey(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetStationApiKeyDto,
  ) {
    return this.roomsService.setStationApiKey(id, dto.apiKey);
  }
}


