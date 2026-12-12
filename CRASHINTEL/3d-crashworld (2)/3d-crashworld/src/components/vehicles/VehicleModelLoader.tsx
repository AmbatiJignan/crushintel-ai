import { MercedesGls580 } from './MercedesGls580';
import {
  ToyotaFortunerLegender,
  type VehicleComponentProps,
} from './ToyotaFortunerLegender';
import type { VehicleId } from '../../vehicles/VehicleCatalog';

interface VehicleModelLoaderProps extends VehicleComponentProps {
  vehicleId: VehicleId;
}

/**
 * Selects the active independent vehicle asset:
 * - toyota_fortuner renders the uploaded Toyota Fortuner Legender GLB
 * - mercedes_gls_580 renders the uploaded Mercedes-Benz GLS 580 GLB
 */
export function VehicleModelLoader({
  vehicleId,
  ...props
}: VehicleModelLoaderProps) {
  if (vehicleId === 'mercedes_gls_580') {
    return <MercedesGls580 {...props} />;
  }
  return <ToyotaFortunerLegender {...props} />;
}
