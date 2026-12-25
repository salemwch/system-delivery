import type { AddressService } from "../src/modules/directory/application/address.service.js";
import { DispatchEventHandler } from "../src/modules/dispatch/application/dispatch-event.handler.js";
import { DispatchExceptionService } from "../src/modules/dispatch/application/exception.service.js";
import { HeuristicOptimizationProvider } from "../src/modules/dispatch/application/optimization.provider.js";
import { RouteStopService } from "../src/modules/dispatch/application/route-stop.service.js";
import { RouteService } from "../src/modules/dispatch/application/route.service.js";
import { WorkQueueService } from "../src/modules/dispatch/application/work-queue.service.js";
import type { DriverService } from "../src/modules/fleet/application/driver.service.js";
import type { VehicleService } from "../src/modules/fleet/application/vehicle.service.js";
import type { HubService } from "../src/modules/network/application/hub.service.js";
import { AuditService } from "../src/modules/platform/application/audit.service.js";
import { FeatureService } from "../src/modules/platform/application/feature.service.js";
import { OutboxService } from "../src/modules/platform/application/outbox.service.js";
import type { ShipmentService } from "../src/modules/shipment/application/shipment.service.js";
import type { DatabaseService } from "../src/shared/database/database.service.js";

interface Neighbours {
  readonly shipments: ShipmentService;
  readonly vehicles: VehicleService;
  readonly drivers: DriverService;
  readonly hubs: HubService;
  readonly addresses: AddressService;
}

/** The dispatch services, wired as `DispatchModule` wires them. */
export function dispatchServices(db: DatabaseService, neighbours: Neighbours) {
  const { shipments, vehicles, drivers, hubs, addresses } = neighbours;
  const outbox = new OutboxService();
  const audit = new AuditService(db);
  const exceptions = new DispatchExceptionService(db, audit);
  const stops = new RouteStopService(db, outbox, shipments, exceptions);
  const routes = new RouteService(
    db,
    outbox,
    audit,
    new FeatureService(db, audit),
    new HeuristicOptimizationProvider(),
    shipments,
    vehicles,
    drivers,
    hubs,
    addresses,
    stops,
  );
  const queue = new WorkQueueService(db, shipments, addresses, vehicles, routes);
  const events = new DispatchEventHandler(db, routes, stops, exceptions);
  return { routes, stops, exceptions, queue, events };
}
