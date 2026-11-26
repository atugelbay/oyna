import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateVenueDto } from './dto/create-venue.dto';
import { UpdateVenueDto } from './dto/update-venue.dto';

@Injectable()
export class VenuesService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateVenueDto) {
    return this.prisma.venue.create({ data: dto });
  }

  publicList() {
    return this.prisma.venue.findMany({
      where: { status: 'OPEN' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async findAll(staffId?: string) {
    return this.prisma.venue.findMany({
      where: staffId ? { staffVenues: { some: { userId: staffId } } } : undefined,
      include: { _count: { select: { rooms: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string, staffId?: string) {
    const venue = await this.prisma.venue.findUnique({
      where: { id, ...(staffId ? { staffVenues: { some: { userId: staffId } } } : {}) },
      include: { rooms: { include: { modes: true } } },
    });
    if (!venue) throw new NotFoundException('Точка не найдена');
    return {
      ...venue,
      rooms: venue.rooms.map(({ stationApiKeyHash: _keyHash, ...room }) => room),
    };
  }

  async update(id: string, dto: UpdateVenueDto) {
    await this.findOne(id);
    return this.prisma.venue.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.venue.delete({ where: { id } });
  }
}


