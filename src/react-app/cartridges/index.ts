import type { DomainConfig, DomainId } from "../types/telemetry";
import { aerospaceCartridge } from "./aerospace";
import { evCartridge } from "./ev";
import { motorsportCartridge } from "./motorsport";
import { orbitalCartridge } from "./orbital";

export const CARTRIDGES: DomainConfig[] = [
	orbitalCartridge,
	motorsportCartridge,
	aerospaceCartridge,
	evCartridge,
];

export function getCartridgeById(id: DomainId): DomainConfig {
	return CARTRIDGES.find((c) => c.id === id) ?? CARTRIDGES[0];
}
