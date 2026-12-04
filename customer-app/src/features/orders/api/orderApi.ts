import axiosInstance from '@/lib/axios/axiosInstance';

export interface OrderItem {
  id: string;
  productId: string;
  productVariantId?: string;
  productName: string;
  productSku: string;
  variantName?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  fulfilmentType?: 'READY_TO_SHIP' | 'MADE_TO_ORDER';
  minPrepDays?: number | null;
  maxPrepDays?: number | null;
  prepTimeType?: 'CALENDAR_DAYS' | 'BUSINESS_DAYS' | null;
  productionNotes?: string | null;
  estimatedReadyDate?: string | null;
}

export interface SellerOrder {
  id: string;
  sellerId: string;
  status: string;
  subtotal: number;
  shippingAmount: number;
  taxAmount: number;
  packingFee: number;
  deliveryMode?: 'PLATFORM' | 'SELF';
  selectedDeliveryMethod?: string;
  deliveryAssignedAt?: string;
  preparationStartedAt?: string;
  targetReadyDate?: string;
  items: OrderItem[];
  seller?: {
    id: string;
    firstName: string;
    lastName: string;
    shop?: {
      name: string;
      slug: string;
    };
  };
  delivery?: {
    id: string;
    deliveryNumber?: string;
    status: string;
    pickupLat?: number | null;
    pickupLng?: number | null;
    dropoffLat?: number | null;
    dropoffLng?: number | null;
    distanceKm?: number | null;
    estimatedDurationMins?: number | null;
    routePolyline?: string | null;
    routeTravelMode?: string | null;
    deliveryPartner?: {
      id: string;
      firstName: string;
      lastName: string;
      vehicleType?: string;
      currentLat?: number | null;
      currentLng?: number | null;
      lastLocationUpdatedAt?: string | null;
      lastLocationAccuracyMeters?: number | null;
    } | null;
  } | null;
}

export interface OrderTimelineEvent {
  id: string;
  entityType: string;
  status: string;
  title: string;
  description?: string;
  occurredAt: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  status: string;
  subtotal: number;
  shippingTotal: number;
  taxTotal: number;
  discountTotal: number;
  packingFeeTotal: number;
  platformFeeTotal: number;
  grandTotal: number;
  placedAt: string;
  sellerOrders: SellerOrder[];
  timelineEvents?: OrderTimelineEvent[];
  shippingAddress?: {
    fullName: string;
    phone: string;
    addressLine1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
}

export const orderApi = {
  getOrders: async (): Promise<{ orders: Order[] }> => {
    const response = await axiosInstance.get('/api/orders');
    return response.data;
  },
  getOrder: async (orderId: string): Promise<{ order: Order }> => {
    const response = await axiosInstance.get(`/api/orders/${orderId}`);
    return response.data;
  },
  cancelOrder: async (orderId: string): Promise<any> => {
    const response = await axiosInstance.patch(`/api/orders/${orderId}/cancel`);
    return response.data;
  },
  confirmDelivery: async (sellerOrderId: string): Promise<any> => {
    const response = await axiosInstance.patch(`/api/orders/seller-order/${sellerOrderId}/confirm`);
    return response.data;
  },
  downloadInvoice: async (orderId: string): Promise<Blob> => {
    const response = await axiosInstance.get(`/api/orders/${orderId}/invoice`, {
      responseType: 'blob',
    });
    return response.data;
  },
};
