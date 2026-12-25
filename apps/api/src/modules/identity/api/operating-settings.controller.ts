import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from "@nestjs/common";
import { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import {
  OperatingSettingsService,
  failureReasonSchema,
  holidaySchema,
  slaTemplateSchema,
  workingHoursSchema,
} from "../../platform/index.js";
import type { FailureReasonView, OperatingSettings } from "../../platform/index.js";
import { RequirePermissions } from "./request-context.js";

/**
 * How the courier operates: its week, its holidays, the reasons a delivery may
 * fail, and what each service promises (docs/01-mvp-scope.md §4.1 #1.8).
 *
 * Every write names the thing it sets, so repeating a request sets the same value
 * and no idempotency key is needed.
 *
 * In `identity` for the reason `TenantSettingsController` is: `platform` depends
 * on nothing, and the permission decorator lives here.
 */
@Controller("v1/operating-config")
@RequirePermissions("tenant:update")
export class OperatingSettingsController {
  constructor(private readonly settings: OperatingSettingsService) {}

  @Get()
  async read(): Promise<OperatingSettings> {
    return this.settings.read();
  }

  @Put("working-hours")
  @HttpCode(HttpStatus.NO_CONTENT)
  async setWorkingHours(
    @Body(zodBody(workingHoursSchema)) body: z.infer<typeof workingHoursSchema>,
  ): Promise<void> {
    await this.settings.setWorkingHours(body);
  }

  @Post("holidays")
  @HttpCode(HttpStatus.NO_CONTENT)
  async addHoliday(
    @Body(zodBody(holidaySchema)) body: z.infer<typeof holidaySchema>,
  ): Promise<void> {
    await this.settings.addHoliday(body);
  }

  @Delete("holidays/:day")
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeHoliday(@Param("day") day: string): Promise<void> {
    await this.settings.removeHoliday(day);
  }

  @Put("failure-reasons/:code")
  async saveFailureReason(
    @Param("code") code: string,
    @Body(zodBody(failureReasonSchema)) body: z.infer<typeof failureReasonSchema>,
  ): Promise<FailureReasonView> {
    return this.settings.saveFailureReason(code, body);
  }

  @Put("sla-templates/:serviceLevel")
  @HttpCode(HttpStatus.NO_CONTENT)
  async setSlaTemplate(
    @Param("serviceLevel") serviceLevel: string,
    @Body(zodBody(slaTemplateSchema)) body: z.infer<typeof slaTemplateSchema>,
  ): Promise<void> {
    await this.settings.setSlaTemplate(serviceLevel, body);
  }
}
