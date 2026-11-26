import { Module } from '@nestjs/common';
import { RoomsController } from './rooms.controller';
import { StationModule } from '../station/station.module';
import { RoomsService } from './rooms.service';

@Module({
  imports: [StationModule],
  controllers: [RoomsController],
  providers: [RoomsService],
  exports: [RoomsService],
})
export class RoomsModule {}


