import { GoogleMapsService } from './googleMaps.service.js';

export interface DeliveryProvider {
  name: string;
  score: number;
  estimatePrice: (pickupAddress: unknown, deliveryAddress: unknown) => Promise<{ amount: number; currency?: string; provider?: string }>;
  createBooking: (payload: unknown) => Promise<any>;
  trackBooking: (providerOrderId: string) => Promise<any>;
}

class BaseProvider implements DeliveryProvider {
  name = 'BASE';
  score = 0;

  async estimatePrice() {
    return { amount: 0, currency: 'INR', provider: this.name };
  }

  async createBooking(payload: unknown) {
    return { providerOrderId: `${this.name.toLowerCase()}_${Date.now()}`, payload };
  }

  async trackBooking(providerOrderId: string) {
    return { providerOrderId, status: 'PENDING' };
  }
}

class PorterProvider extends BaseProvider {
  name = 'PORTER';
  score = 85;

  override async estimatePrice() {
    return { amount: 80, currency: 'INR', provider: this.name };
  }
}

class ShiprocketProvider extends BaseProvider {
  name = 'SHIPROCKET';
  score = 78;

  override async estimatePrice() {
    return { amount: 92, currency: 'INR', provider: this.name };
  }
}

class LocalCourierProvider extends BaseProvider {
  name = 'LOCAL_COURIER';
  score = 72;

  override async estimatePrice() {
    return { amount: 65, currency: 'INR', provider: this.name };
  }
}

const providers: DeliveryProvider[] = [
  new PorterProvider(),
  new ShiprocketProvider(),
  new LocalCourierProvider(),
];

export const resolveCoordinatePair = (point: any): { lat: number; lng: number } | null => {
  if (!point) return null;
  const lat = Number(point.latitude ?? point.lat);
  const lng = Number(point.longitude ?? point.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
};

export class DeliveryDecisionEngine {
  static async selectProvider({ pickupAddress, dropoffAddress }: { pickupAddress: any; dropoffAddress: any }) {
    const origin = resolveCoordinatePair(pickupAddress);
    const destination = resolveCoordinatePair(dropoffAddress);

    let effectiveDistanceKm = 12;
    if (origin && destination) {
      const route = await GoogleMapsService.calculateRoute(origin, destination);
      effectiveDistanceKm = route.roadDistanceKm ?? route.distanceKm;
    }

    const scoredProviders = providers.map((provider) => {
      const distancePenalty = Math.max(0, effectiveDistanceKm - 10) * 1.8;
      const score = provider.score - distancePenalty + (provider.name === 'PORTER' ? 8 : 0);
      return { ...provider, score };
    });

    scoredProviders.sort((a, b) => b.score - a.score);
    return scoredProviders[0];
  }
}
