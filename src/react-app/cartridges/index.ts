import type { DomainConfig, DomainId } from "../types/telemetry";
import { motorsportCartridge } from "./motorsport";

export const CARTRIDGES: DomainConfig[] = [motorsportCartridge];

export function getCartridgeById(id: DomainId): DomainConfig | undefined {
	return CARTRIDGES.find((c) => c.id === id);
}
