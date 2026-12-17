"use client";

import { useEffect } from "react";
import { track } from "@/lib/shipsite-events";

/** The pricing page shows prices: one price_view for the funnel record. */
export default function PriceView() {
  useEffect(() => {
    track("price_view", { where: "pricing" });
  }, []);
  return null;
}
