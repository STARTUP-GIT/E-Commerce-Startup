import type { Metadata } from "next";
import DeliveryLandingClient from "@/components/home/DeliveryLandingClient";

export const metadata: Metadata = {
  alternates: {
    canonical: "/",
  },
  openGraph: {
    url: "/",
  },
};

export default function DeliveryHomePage() {
  return <DeliveryLandingClient />;
}
