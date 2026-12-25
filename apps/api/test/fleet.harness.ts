import { randomBytes } from "node:crypto";

import { DriverService } from "../src/modules/fleet/application/driver.service.js";
import { PasswordService } from "../src/modules/identity/application/password.service.js";
import { UserService } from "../src/modules/identity/application/user.service.js";
import type { HubService } from "../src/modules/network/application/hub.service.js";
import { AuditService } from "../src/modules/platform/application/audit.service.js";
import { OutboxService } from "../src/modules/platform/application/outbox.service.js";
import { FieldCipher } from "../src/shared/crypto/index.js";
import type { DatabaseService } from "../src/shared/database/database.service.js";

/** Drivers with everything they need, for a suite that builds its services by hand. */
export function driverService(db: DatabaseService, hubs: HubService): DriverService {
  const outbox = new OutboxService();
  const users = new UserService(db, new PasswordService(), outbox, new AuditService(db));
  return new DriverService(db, outbox, hubs, new FieldCipher(randomBytes(32)), users);
}
