import { Module } from '@nestjs/common';
import { IbsCbsService } from './ibscbs.service';

/** IBS/CBS (LC 214/2025): vigências por data fiscal e regras por NCM. PrismaService vem do DatabaseModule (global). */
@Module({
  providers: [IbsCbsService],
  exports: [IbsCbsService],
})
export class ReformaTributariaModule {}
