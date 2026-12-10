'use client';

import React, { useState } from 'react';
import { useCheckout } from '../hooks/useCheckout';
import { useProfile } from '@/features/auth/profile/hooks/useProfile';
import { usePayment } from '@/features/payments/hooks/usePayment';
import { useSession } from 'next-auth/react';
import { productListService } from '../../products/product-list/services/productListService';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/shared/components/Card';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Badge } from '@/shared/components/Badge';
import { Skeleton } from '@/shared/components/Skeleton';
import { MapPin, Ticket, ShieldCheck, ShieldAlert, CreditCard, ChevronRight, Truck, Info, Package, Check } from 'lucide-react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { profileApi } from '@/features/auth/profile/api/profileApi';
import { useLocationStore } from '@/lib/store/locationStore';
import { useSearchParams } from 'next/navigation';

import { checkoutApi } from '../api/checkoutApi';

export function CheckoutPage() {
  const { data: session } = useSession();
  const { profile, isLoading: profileLoading } = useProfile();
  const searchParams = useSearchParams();
  const isBuyNow = searchParams.get('buyNow') === 'true';
  const buyNowParams = isBuyNow ? {
    productId: searchParams.get('productId') || '',
    productVariantId: searchParams.get('variantId') || undefined,
    quantity: parseInt(searchParams.get('quantity') || '1', 10)
  } : undefined;

  const [selectedDeliveryMethod, setSelectedDeliveryMethod] = useState<string>('ATLASBASKET_DELIVERY');
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>('');
  const [selectedPackagingIds, setSelectedPackagingIds] = useState<string[]>([]);

  const selectedPackaging = React.useMemo(() => {
    return selectedPackagingIds.map((id) => ({ packagingOptionId: id, quantity: 1 }));
  }, [selectedPackagingIds]);

  const {
    summary,
    isLoading: checkoutLoading,
    validation,
    applyCoupon,
    isApplyingCoupon,
    removeCoupon,
    couponCode,
  } = useCheckout(buyNowParams, selectedDeliveryMethod, selectedPackaging);

  const { processPayment, processCodPayment, isProcessing: paymentLoading, error: paymentError } = usePayment();

  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [couponInput, setCouponInput] = useState('');

  // Fetch enabled payment methods
  const { data: paymentMethodsData } = useQuery({
    queryKey: ['enabled-payment-methods'],
    queryFn: checkoutApi.getPaymentMethods,
    staleTime: 5 * 60 * 1000,
  });

  // Fetch enabled delivery methods
  const { data: deliveryMethodsData } = useQuery({
    queryKey: ['enabled-delivery-methods-checkout'],
    queryFn: checkoutApi.getDeliveryMethods,
    staleTime: 5 * 60 * 1000,
  });

  const enabledMethods = paymentMethodsData?.paymentMethods || [];

  const enabledDeliveryMethods = deliveryMethodsData?.deliveryMethods || [];
  const isAtlasBasketGloballyEnabled = enabledDeliveryMethods.some((m) => m.code === 'ATLASBASKET_DELIVERY' || m.code === 'PORTAL_DELIVERY');
  const isThirdPartyGloballyEnabled = enabledDeliveryMethods.some((m) => m.code === 'THIRD_PARTY_DELIVERY' || m.code === 'THIRD_PARTY_ONLINE');
  const isSellerDeliveryGloballyEnabled = enabledDeliveryMethods.some((m) => m.code === 'SELLER_DELIVERY' || m.code === 'SELF_DELIVERY');

  const { data: locationsConfig } = useQuery({
    queryKey: ['locations-config'],
    queryFn: profileApi.getLocationsStates,
    staleTime: 10 * 60 * 1000,
  });

  const addresses = profile?.addresses || [];
  const activeAddress = addresses.find((a) => a.id === selectedAddressId) || addresses.find((a) => a.isDefault) || addresses[0];

  const { data: ssotServiceability, isError: isServiceabilityError, refetch: refetchServiceability } = useQuery({
    queryKey: [
      'checkout-serviceability',
      activeAddress?.id,
      activeAddress?.state,
      activeAddress?.district,
      activeAddress?.city,
      activeAddress?.area,
      activeAddress?.postalCode,
      activeAddress?.latitude,
      activeAddress?.longitude,
    ],
    queryFn: async () => {
      if (!activeAddress) return null;
      const params = new URLSearchParams();
      if (activeAddress.state) params.set('state', activeAddress.state);
      if (activeAddress.district) params.set('district', activeAddress.district);
      if (activeAddress.city) params.set('city', activeAddress.city);
      const locLabel = activeAddress.locality || activeAddress.sublocality || activeAddress.area;
      if (locLabel) params.set('locality', locLabel);
      if (activeAddress.postalCode) params.set('postalCode', activeAddress.postalCode);
      if (activeAddress.latitude !== undefined && activeAddress.latitude !== null && activeAddress.longitude !== undefined && activeAddress.longitude !== null) {
        params.set('lat', String(activeAddress.latitude));
        params.set('lng', String(activeAddress.longitude));
      }
      if (activeAddress.accuracyMeters !== undefined && activeAddress.accuracyMeters !== null) {
        params.set('accuracyMeters', String(activeAddress.accuracyMeters));
      }
      if (activeAddress.locationSource) params.set('locationSource', activeAddress.locationSource);
      if (activeAddress.placeId) params.set('placeId', activeAddress.placeId);
      params.set('userRole', 'CUSTOMER');
      params.set('source', 'CUSTOMER_WEB');
      const res = await fetch(`/api/serviceability/check?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error('SERVICEABILITY_CHECK_FAILED');
      }
      return res.json();
    },
    enabled: !!activeAddress,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const isPortalCovered = activeAddress
    ? (ssotServiceability ? Boolean(ssotServiceability.serviceable ?? ssotServiceability.isServiceable) : false)
    : false;

  // Compute available delivery methods based on admin enablement and address eligibility
  const availableDeliveryMethods = React.useMemo(() => {
    const list: Array<{ code: string; name: string; description: string; badge: string; isFree: boolean }> = [];

    if (isAtlasBasketGloballyEnabled && isPortalCovered) {
      list.push({
        code: 'ATLASBASKET_DELIVERY',
        name: 'AtlasBasket Delivery',
        description: 'Delivered using AtlasBasket local logistics fleet',
        badge: 'Standard Charge',
        isFree: false,
      });
    }

    if (isThirdPartyGloballyEnabled) {
      list.push({
        code: 'THIRD_PARTY_DELIVERY',
        name: 'Third-Party Online Delivery',
        description: 'Fulfilled through partner external logistics platform',
        badge: 'Standard Charge',
        isFree: false,
      });
    }

    if (isSellerDeliveryGloballyEnabled) {
      list.push({
        code: 'SELLER_DELIVERY',
        name: 'Seller Delivery',
        description: 'Delivered directly by seller',
        badge: 'Free Shipping (₹0)',
        isFree: true,
      });
    }

    return list;
  }, [isAtlasBasketGloballyEnabled, isPortalCovered, isThirdPartyGloballyEnabled, isSellerDeliveryGloballyEnabled]);

  React.useEffect(() => {
    if (availableDeliveryMethods.length > 0) {
      const exists = availableDeliveryMethods.some(
        (m) =>
          m.code === selectedDeliveryMethod ||
          (selectedDeliveryMethod === 'PORTAL_DELIVERY' && m.code === 'ATLASBASKET_DELIVERY') ||
          (selectedDeliveryMethod === 'SELF_DELIVERY' && m.code === 'SELLER_DELIVERY')
      );
      if (!exists) {
        setSelectedDeliveryMethod(availableDeliveryMethods[0].code);
      }
    } else {
      setSelectedDeliveryMethod('');
    }
  }, [availableDeliveryMethods, selectedDeliveryMethod]);

  React.useEffect(() => {
    if (enabledMethods.length > 0 && !selectedPaymentMethod) {
      const defaultMethod = enabledMethods[0]?.code;
      if (defaultMethod) {
        setSelectedPaymentMethod(defaultMethod);
      }
    }
  }, [enabledMethods, selectedPaymentMethod]);

  const handleApplyCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    if (!couponInput.trim()) return;
    applyCoupon(couponInput.trim());
  };

  const handleAddressSelect = (addr: any) => {
    setSelectedAddressId(addr.id);
  };

  const handlePlaceOrder = () => {
    const addr = activeAddress;
    if (!addr || !selectedDeliveryMethod || availableDeliveryMethods.length === 0) return;

    if (
      (selectedDeliveryMethod === 'ATLASBASKET_DELIVERY' || selectedDeliveryMethod === 'PORTAL_DELIVERY') &&
      !isPortalCovered
    ) {
      return;
    }

    if (selectedPaymentMethod === 'COD') {
      processCodPayment({
        shippingAddressId: addr.id,
        couponCode: couponCode || undefined,
        buyNow: buyNowParams,
        selectedDeliveryMethod,
        selectedPackaging,
      });
    } else {
      processPayment({
        shippingAddressId: addr.id,
        couponCode: couponCode || undefined,
        userEmail: session?.user?.email || '',
        userName: session?.user?.name || 'Customer',
        buyNow: buyNowParams,
        selectedDeliveryMethod,
        selectedPackaging,
      });
    }
  };

  if (profileLoading || checkoutLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <Skeleton className="h-8 sm:h-10 w-1/3 sm:w-1/4" />
        <div className="grid lg:grid-cols-[1fr_380px] gap-6 sm:gap-8">
          <Skeleton className="h-80 sm:h-96 w-full" />
          <Skeleton className="h-[350px] sm:h-[400px] w-full" />
        </div>
      </div>
    );
  }



  const subtotal = summary?.subtotal || 0;
  const shippingTotal = summary?.shippingTotal || 0;
  const packingFeeTotal = summary?.packingFeeTotal || 0;
  const platformFeeTotal = summary?.platformFeeTotal || 0;
  const discountTotal = summary?.discountTotal || 0;
  const taxTotal = summary?.taxTotal || 0;
  const grandTotal = summary?.grandTotal || 0;
  const items = summary?.items || [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8">
      {/* Title */}
      <div className="border-b border-border pb-4 sm:pb-6">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight bg-gradient-to-r from-foreground to-zinc-400 bg-clip-text text-transparent">
          Secure Checkout
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
          Review your items, choose shipping, and complete your payment securely.
        </p>
      </div>

      {/* Main Grid */}
      <div className="grid lg:grid-cols-[1fr_380px] gap-6 sm:gap-8 items-start">
        {/* Left Column: Address and Coupons */}
        <div className="space-y-6">
          {/* Address select */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MapPin className="h-5 w-5 text-primary" />
                Shipping Destination
              </CardTitle>
              <CardDescription>Select where your order should be delivered.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {addresses.length > 0 ? (
                <div className="grid gap-3">
                  {addresses.map((addr) => {
                    const isSelected = activeAddress?.id === addr.id;
                    return (
                      <div
                        key={addr.id}
                        onClick={() => handleAddressSelect(addr)}
                        className={`p-3 sm:p-4 border rounded-xl cursor-pointer transition-all ${
                          isSelected
                            ? 'border-primary bg-primary/[0.03]'
                            : 'border-border bg-zinc-950/20 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1">
                          <span className="font-semibold text-xs sm:text-sm">{addr.fullName}</span>
                          <Badge variant="secondary" className="text-[9px] sm:text-xs">{addr.type}</Badge>
                          {addr.isDefault && <Badge variant="default" className="text-[9px] sm:text-xs">Default</Badge>}
                        </div>
                        <p className="text-[11px] sm:text-xs text-muted-foreground">{addr.addressLine1}</p>
                        <p className="text-[11px] sm:text-xs text-muted-foreground">
                          {addr.city}, {addr.state} {addr.postalCode}
                        </p>
                        <p className="text-[9px] sm:text-[10px] text-muted-foreground font-medium pt-1">Phone: {addr.phone}</p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-6 border border-dashed border-border rounded-xl space-y-3">
                  <p className="text-sm text-muted-foreground">No saved addresses found.</p>
                  <Link href="/profile">
                    <Button size="sm">Add Address in Profile</Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Delivery Method Selection Card */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Truck className="h-4 w-4 text-primary" />
                <span>Delivery Method</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Select your preferred delivery fulfillment method.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isServiceabilityError ? (
                <div className="p-3.5 text-xs font-medium text-amber-400 bg-amber-500/10 rounded-xl border border-amber-500/20 flex items-center justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                    <div>
                      <span className="font-bold block">Serviceability Check Failed</span>
                      <span>Could not verify delivery availability right now. Please retry.</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => refetchServiceability()}
                    className="px-3 py-1.5 rounded-lg bg-amber-400 text-zinc-950 font-semibold text-xs shrink-0 hover:bg-amber-300 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : availableDeliveryMethods.length === 0 ? (
                <div className="p-3.5 text-xs font-medium text-amber-400 bg-amber-500/10 rounded-xl border border-amber-500/20 flex items-start gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                  <div>
                    <span className="font-bold block">Delivery Unavailable</span>
                    <span>AtlasBasket does not currently deliver to {activeAddress?.area || activeAddress?.city || 'this area'}, {activeAddress?.state}.</span>
                  </div>
                </div>
              ) : (
                <div className="grid gap-2.5">
                  {availableDeliveryMethods.map((dm) => {
                    const isSelected =
                      selectedDeliveryMethod === dm.code ||
                      (selectedDeliveryMethod === 'PORTAL_DELIVERY' && dm.code === 'ATLASBASKET_DELIVERY') ||
                      (selectedDeliveryMethod === 'SELF_DELIVERY' && dm.code === 'SELLER_DELIVERY');

                    return (
                      <div
                        key={dm.code}
                        onClick={() => setSelectedDeliveryMethod(dm.code)}
                        className={`p-3.5 border rounded-xl cursor-pointer transition-all ${
                          isSelected
                            ? 'border-primary bg-primary/[0.04]'
                            : 'border-border bg-zinc-950/20 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex justify-between items-center">
                          <div>
                            <span className="font-bold text-foreground text-xs sm:text-sm block">
                              • {dm.name}
                            </span>
                            <span className="text-[11px] text-muted-foreground mt-0.5 block">
                              {dm.description}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant={dm.isFree ? 'success' : 'outline'} className="text-[10px]">
                              {dm.badge}
                            </Badge>
                            {isSelected && (
                              <Badge variant="default" className="text-[10px]">
                                Selected
                              </Badge>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* In-House Fleet Coverage Warning */}
              {isAtlasBasketGloballyEnabled && activeAddress && !isPortalCovered && (
                <div className="p-2.5 text-xs text-amber-400/90 bg-amber-500/5 rounded-lg border border-amber-500/10 flex items-center gap-2 mt-2">
                  <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="text-[11px]">
                    AtlasBasket Delivery is not yet operational in {activeAddress.city}, {activeAddress.state}.
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Packaging & Protection Options */}
          {summary?.availablePackaging && summary.availablePackaging.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-bold">
                  <Package className="h-4 w-4 text-primary" />
                  Packaging &amp; Protection
                </CardTitle>
                <CardDescription className="text-xs">
                  Select premium boxes, gift wrapping, or specialized protective packaging for your items.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {/* Mandatory Packaging Disclosures */}
                {summary.availablePackaging
                  .filter((p) => !p.isOptional)
                  .map((pkg) => (
                    <div
                      key={pkg.id}
                      className="p-3 border border-amber-500/20 bg-amber-500/5 rounded-xl flex items-center justify-between text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">{pkg.name}</span>
                          <Badge variant="outline" className="text-[9px] text-amber-400 border-amber-500/30">
                            Required by {pkg.shopName || 'Seller'}
                          </Badge>
                        </div>
                        {pkg.description && (
                          <p className="text-[11px] text-muted-foreground">{pkg.description}</p>
                        )}
                      </div>
                      <span className="font-bold text-foreground shrink-0 pl-2">
                        +{productListService.formatPrice(pkg.price)}
                      </span>
                    </div>
                  ))}

                {/* Optional Packaging Choices */}
                {summary.availablePackaging.some((p) => p.isOptional) && (
                  <div className="space-y-2.5 pt-1">
                    <span className="text-[11px] font-semibold text-muted-foreground block">
                      Optional Add-ons
                    </span>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {summary.availablePackaging
                        .filter((p) => p.isOptional)
                        .map((pkg) => {
                          const isSelected = selectedPackagingIds.includes(pkg.id);
                          return (
                            <div
                              key={pkg.id}
                              onClick={() => {
                                setSelectedPackagingIds((prev) =>
                                  isSelected ? prev.filter((id) => id !== pkg.id) : [...prev, pkg.id]
                                );
                              }}
                              className={`p-3 border rounded-xl cursor-pointer transition-all flex flex-col justify-between gap-2.5 ${
                                isSelected
                                  ? 'border-primary bg-primary/[0.04] ring-1 ring-primary/20'
                                  : 'border-border bg-zinc-950/20 hover:border-zinc-700'
                              }`}
                            >
                              <div className="flex items-start gap-2.5">
                                <div className="h-11 w-11 rounded-lg bg-zinc-800/80 border border-border flex items-center justify-center shrink-0 overflow-hidden">
                                  {pkg.imageUrl ? (
                                    <img
                                      src={pkg.imageUrl}
                                      alt={pkg.name}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <Package className="h-5 w-5 text-muted-foreground" />
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-semibold text-xs text-foreground truncate">
                                      {pkg.name}
                                    </span>
                                    <span className="font-bold text-xs text-emerald-400 shrink-0">
                                      +{productListService.formatPrice(pkg.price)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    {pkg.type && (
                                      <Badge variant="outline" className="text-[9px] px-1 py-0 uppercase">
                                        {pkg.type}
                                      </Badge>
                                    )}
                                    <span className="text-[10px] text-zinc-500 truncate">
                                      {pkg.shopName}
                                    </span>
                                  </div>
                                  {pkg.description && (
                                    <p className="text-[10px] text-muted-foreground mt-1 line-clamp-1">
                                      {pkg.description}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center justify-between pt-1 border-t border-border/50 text-[11px]">
                                <span className={isSelected ? 'text-primary font-bold' : 'text-zinc-500'}>
                                  {isSelected ? 'Added to order' : 'Click to add'}
                                </span>
                                <div
                                  className={`h-4 w-4 rounded border flex items-center justify-center transition-colors ${
                                    isSelected
                                      ? 'bg-primary border-primary text-black'
                                      : 'border-zinc-600 bg-transparent'
                                  }`}
                                >
                                  {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Payment Method Selection */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-primary" />
                Payment Mode
              </CardTitle>
              <CardDescription>Select your preferred payment method.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {enabledMethods.length === 0 ? (
                <p className="text-xs text-muted-foreground">Loading available payment methods...</p>
              ) : (
                enabledMethods.map((pm) => {
                  const isSelected = selectedPaymentMethod === pm.code;
                  return (
                    <div
                      key={pm.id}
                      onClick={() => setSelectedPaymentMethod(pm.code)}
                      className={`p-3.5 border rounded-xl cursor-pointer transition-all ${
                        isSelected
                          ? 'border-primary bg-primary/[0.03]'
                          : 'border-border bg-zinc-950/20 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex justify-between items-center">
                        <div>
                          <span className="font-semibold text-xs sm:text-sm block">{pm.name}</span>
                          <span className="text-[11px] text-muted-foreground">
                            {pm.code === 'COD'
                              ? 'Pay with cash upon package delivery'
                              : pm.description || 'Fast & secure online gateway'}
                          </span>
                        </div>
                        {isSelected && <Badge variant="default" className="text-[10px]">Selected</Badge>}
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {/* Validation details */}
          {validation && !validation.isValid && (
            <div className="p-4 text-xs font-semibold text-destructive bg-destructive/10 rounded-xl border border-destructive/20 flex items-start gap-2">
              <ShieldAlert className="h-5 w-5 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm">
                  {validation.message?.toLowerCase().includes('offline') ? 'Shop Unavailable' : 'Delivery Conflict'}
                </p>
                <p className="mt-1 text-muted-foreground leading-relaxed">{validation.message}</p>
                <p className="mt-2 text-[10px] uppercase tracking-wider text-destructive font-bold">
                  {validation.message?.toLowerCase().includes('offline')
                    ? 'Notice: Products from offline shops cannot be checked out. Existing cart items are preserved.'
                    : 'Tip: All items in your cart must belong to vendors located in your shipping city.'}
                </p>
              </div>
            </div>
          )}

          {/* Coupon promotions */}
          {items.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Ticket className="h-5 w-5 text-primary" />
                  Apply Coupon
                </CardTitle>
                <CardDescription>Enter a voucher code to claim discounts.</CardDescription>
              </CardHeader>
              <CardContent>
                {couponCode ? (
                  <div className="flex items-center justify-between p-3 border border-emerald-500/20 bg-emerald-500/10 rounded-xl">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-500" />
                      <span className="font-bold text-sm text-emerald-600 dark:text-emerald-400">
                        {couponCode} Applied!
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeCoupon(couponCode)}
                      className="text-xs text-red-500 hover:text-red-600 hover:bg-transparent"
                    >
                      Remove
                    </Button>
                  </div>
                ) : (
                  <form onSubmit={handleApplyCoupon} className="flex gap-2">
                    <Input
                      placeholder="e.g. SAVE20"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value)}
                    />
                    <Button type="submit" isLoading={isApplyingCoupon}>
                      Apply
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column: Summary breakdown */}
        <div className="space-y-6">
          <Card className="border-border shadow-xl">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle>Order Summary</CardTitle>
            </CardHeader>
            <CardContent className="p-6 space-y-4">
              {/* Items listing */}
              <div className="max-h-48 overflow-y-auto space-y-3 pr-2">
                {items.map((item, idx) => (
                  <div key={idx} className="flex justify-between items-start text-xs gap-3">
                    <div className="flex-1 space-y-0.5">
                      <span className="font-semibold text-foreground block line-clamp-1">{item.name}</span>
                      {item.variantName && (
                        <span className="text-[10px] text-muted-foreground">Option: {item.variantName}</span>
                      )}
                      <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                        {item.fulfilmentType === 'MADE_TO_ORDER' ? (
                          <span className="text-[9px] font-bold text-purple-400 bg-purple-500/10 border border-purple-500/20 px-1.5 py-0.2 rounded">
                            Made to Order ({item.minPrepDays || 1}–{item.maxPrepDays || 1}d)
                          </span>
                        ) : (
                          <span className="text-[9px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.2 rounded">
                            Ready to Ship
                          </span>
                        )}
                        <span className="text-[10px] text-muted-foreground">Qty: {item.quantity}</span>
                      </div>
                      {item.productionNotes && (
                        <span className="text-[10px] text-zinc-400 italic block">Note: {item.productionNotes}</span>
                      )}
                    </div>
                    <span className="font-bold text-foreground">
                      {productListService.formatPrice(item.totalPrice)}
                    </span>
                  </div>
                ))}
              </div>

              {items.some((i) => i.fulfilmentType === 'MADE_TO_ORDER') && (
                <div className="p-3 bg-purple-500/10 border border-purple-500/20 rounded-xl text-xs space-y-1">
                  <div className="flex items-center gap-1.5 text-purple-400 font-bold">
                    <Package className="h-3.5 w-3.5 shrink-0" />
                    <span>Made-to-Order Fulfilment</span>
                  </div>
                  <p className="text-[11px] text-zinc-300 leading-relaxed">
                    This order contains custom manufactured items. Dispatch begins after all items are ready. Preparation time is separate from delivery transit time.
                  </p>
                </div>
              )}

              <div className="border-t border-border pt-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-semibold text-foreground">
                    {productListService.formatPrice(subtotal)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Shipping</span>
                  <span className="font-semibold text-foreground">
                    {shippingTotal > 0 ? productListService.formatPrice(shippingTotal) : 'Free'}
                  </span>
                </div>
                {packingFeeTotal > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Packing Fee</span>
                      <span className="font-semibold text-foreground">
                        {productListService.formatPrice(packingFeeTotal)}
                      </span>
                    </div>
                    {summary?.packagingSnapshots && summary.packagingSnapshots.length > 0 && (
                      <div className="pl-2 space-y-0.5 text-[10px] text-zinc-400">
                        {summary.packagingSnapshots.map((snap: any, idx: number) => (
                          <div key={idx} className="flex justify-between">
                            <span>• {snap.name}</span>
                            <span>{productListService.formatPrice(snap.totalFee)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {platformFeeTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Platform Fee</span>
                    <span className="font-semibold text-foreground">
                      {productListService.formatPrice(platformFeeTotal)}
                    </span>
                  </div>
                )}
                {discountTotal > 0 && (
                  <div className="flex justify-between text-emerald-500 font-semibold">
                    <span>Coupon Discount</span>
                    <span>-{productListService.formatPrice(discountTotal)}</span>
                  </div>
                )}
                {/* GST Tax Breakdown */}
                {taxTotal > 0 ? (
                  summary?.isInterState ? (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground flex items-center gap-1">
                        <span>IGST</span>
                        <span className="text-[10px] text-zinc-500">({summary.placeOfSupplyState || 'Inter-state'})</span>
                      </span>
                      <span className="font-semibold text-foreground">
                        {productListService.formatPrice(taxTotal)}
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">CGST</span>
                        <span className="font-semibold text-foreground">
                          {productListService.formatPrice((summary?.productCgstTotal || 0) + (summary?.platformFeeCgstTotal || 0) || (taxTotal / 2))}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">SGST ({summary?.placeOfSupplyState || 'Intra-state'})</span>
                        <span className="font-semibold text-foreground">
                          {productListService.formatPrice((summary?.productSgstTotal || 0) + (summary?.platformFeeSgstTotal || 0) || (taxTotal / 2))}
                        </span>
                      </div>
                    </>
                  )
                ) : (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Taxes (GST)</span>
                    <span className="font-semibold text-foreground">
                      {productListService.formatPrice(0)}
                    </span>
                  </div>
                )}
              </div>

              <div className="border-t border-border pt-3 sm:pt-4 flex justify-between items-center">
                <span className="text-xs sm:text-sm font-bold text-foreground">Total Amount</span>
                <span className="text-base sm:text-xl font-extrabold text-foreground bg-gradient-to-r from-primary to-purple-400 bg-clip-text text-transparent">
                  {productListService.formatPrice(grandTotal)}
                </span>
              </div>

              {paymentError && (
                <div className="p-3 text-xs font-semibold text-destructive bg-destructive/10 rounded-lg border border-destructive/20 mt-4">
                  {paymentError}
                </div>
              )}
            </CardContent>

            <CardFooter className="bg-zinc-950/40 p-6">
              <Button
                onClick={handlePlaceOrder}
                isLoading={paymentLoading}
                disabled={
                  items.length === 0 ||
                  !activeAddress ||
                  (validation && !validation.isValid) ||
                  !selectedDeliveryMethod ||
                  availableDeliveryMethods.length === 0 ||
                  ((selectedDeliveryMethod === 'ATLASBASKET_DELIVERY' || selectedDeliveryMethod === 'PORTAL_DELIVERY') && !isPortalCovered)
                }
                className="w-full flex items-center justify-center gap-2 py-6 text-sm font-bold cursor-pointer"
              >
                <CreditCard className="h-4.5 w-4.5" />
                {selectedPaymentMethod === 'COD' ? 'Place Order (Cash on Delivery)' : 'Pay Securely (Razorpay)'}
              </Button>
            </CardFooter>
          </Card>
        </div>
      </div>
    </div>
  );
}
