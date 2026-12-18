"use client";

import { Analytics } from "@vercel/analytics/next";

/**
 * Vercel Web Analytics (page views only). Query strings are dropped before
 * sending: Scan & send links can carry a recipient address and an amount.
 */
export function PageAnalytics() {
  return (
    <Analytics
      beforeSend={(event) => {
        const url = new URL(event.url);
        url.search = "";
        url.hash = "";
        return { ...event, url: url.toString() };
      }}
    />
  );
}
