import { Controller, Get, Post, Param, Query } from '@nestjs/common';
import { DlqService } from '../services/dlq.service';

@Controller('admin/queues/dlq')
export class DlqController {
  constructor(private readonly dlqService: DlqService) {}

  @Get()
  async getDlqJobs(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.dlqService.listDlqJobs(Number(page), Number(limit));
  }

  @Post('replay/:jobId')
  async replayJob(@Param('jobId') jobId: string) {
    return this.dlqService.replayJob(jobId);
  }

  @Post('replay-all')
  async replayAll() {
    return this.dlqService.replayAll();
  }
}
