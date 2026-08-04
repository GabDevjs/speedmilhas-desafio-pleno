import { Module } from '@nestjs/common';

import { SuppliersModule } from '../suppliers/suppliers.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [SuppliersModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
